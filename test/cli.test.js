import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient } from '../src/api.js';

const cli = new URL('../src/cli.js', import.meta.url).pathname;
const run = (args, env) => new Promise((ok) => execFile(process.execPath, [cli, ...args], { env: { ...process.env, ...env } }, (e, stdout, stderr) => ok({ code: e?.code ?? 0, stdout, stderr })));
const listen = async (handler) => { const s = createServer(handler); await new Promise((r) => s.listen(0, '127.0.0.1', r)); return { url: `http://127.0.0.1:${s.address().port}`, close: () => s.close() }; };

test('end to end: pages, read-only, report, state and alerts', async (t) => {
  const methods = new Set(), alerts = []; let alertStatus = 500;
  const old = new Date(Date.now() - 5 * 86_400_000).toISOString();
  const wf = (id, name) => ({ id, name, active: true, activeVersionId: 'v', updatedAt: old, connections: {}, settings: {}, nodes: [{ name: 'E', type: 'n8n-nodes-base.scheduleTrigger', parameters: {} }] });
  const n8n = await listen((q, r) => {
    methods.add(q.method); const u = new URL(q.url, 'http://x');
    if (q.headers['x-n8n-api-key'] !== 'k') { r.statusCode = 401; return r.end('{}'); }
    const body = u.pathname.endsWith('/workflows')
      ? u.searchParams.get('cursor') ? { data: [wf('2', 'Second')], nextCursor: null } : { data: [wf('1', '<img src=x>\u001b[2J')], nextCursor: 'c' }
      : { data: [{ id: '9', mode: 'trigger', status: 'success', startedAt: old, data: {} }], nextCursor: null };
    r.end(JSON.stringify(body));
  });
  const hook = await listen((q, r) => { let b = ''; q.on('data', (d) => (b += d)).on('end', () => { alerts.push(b); r.statusCode = alertStatus; r.end(); }); });
  t.after(() => { n8n.close(); hook.close(); });
  const dir = await mkdtemp(join(tmpdir(), 'qf-')), html = join(dir, 'r.html'), config = join(dir, 'c.json');
  await writeFile(config, JSON.stringify({ instances: [{ name: 'Acme', url: n8n.url, apiKeyEnv: 'K' }] }));
  const args = ['--config', config, '--html', html, '--state', join(dir, 's.json')], env = { K: 'k', QUIETFAIL_NOTIFY_URL: hook.url };

  assert.equal((await run(args, env)).code, 2, 'failed alert is reported');
  alertStatus = 200;
  const second = await run(args, env);
  assert.equal(second.code, 1); assert.match(second.stdout, /Second/); assert.ok(!second.stdout.includes('\u001b'));
  assert.equal(alerts.length, 2, 'failed alert was retried');
  await run(args, env);
  assert.equal(alerts.length, 2, 'the same problem is not announced twice');
  assert.deepEqual([...methods], ['GET']);
  const page = await readFile(html, 'utf8');
  assert.ok(!page.includes('<img')); assert.match(page, /2 problems to fix now/);

  const denied = await run(['--config', config, '--no-state'], { K: 'wrong' });
  assert.equal(denied.code, 2); assert.match(denied.stdout, /rejected/);
  assert.match((await run(['--config', config], { K: '' })).stderr, /K is not set/);
});
test('client: waits out rate limits and never follows redirects', async (t) => {
  let n = 0; const waits = [];
  const s = await listen((q, r) => {
    if (q.url.includes('/executions')) { r.writeHead(302, { location: 'http://127.0.0.1:1/' }); return r.end(); }
    if (!n++) { r.writeHead(429, { 'retry-after': '7' }); return r.end(); }
    r.end('{"data":[]}');
  });
  t.after(() => s.close());
  const api = createClient({ url: s.url, apiKey: 'k', wait: async (ms) => { waits.push(ms); }, retries: 1 });
  assert.deepEqual(await api.workflows(), []); assert.deepEqual(waits, [7000]);
  await assert.rejects(api.executions({}), /could not reach/);
});
