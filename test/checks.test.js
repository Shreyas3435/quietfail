import test from 'node:test';
import assert from 'node:assert/strict';
import { checkWorkflow } from '../src/checks.js';
import { cleanMessage } from '../src/redact.js';
const NOW = Date.UTC(2026, 11, 24, 12), H = 3_600_000;
const every = { name: 'Every', type: 'n8n-nodes-base.scheduleTrigger', parameters: { rule: { interval: [{ field: 'hours' }] } } };
const call = (extra) => ({ name: 'Call', type: 'n8n-nodes-base.httpRequest', ...extra });
const done = { name: 'Done', type: 'n8n-nodes-base.noOp' };
const to = (node) => [{ node, type: 'main', index: 0 }];
const wf = (o = {}) => ({ id: '1', name: 'W', active: true, activeVersionId: 'v', updatedAt: new Date(NOW - 900 * H).toISOString(), settings: {},
  nodes: [every, call(), done], connections: { Every: { main: [to('Call')] }, Call: { main: [to('Done')] } }, ...o });
const run = (hoursAgo, status = 'success', data, mode = 'trigger') => ({ id: String(1000 - hoursAgo), mode, status, startedAt: new Date(NOW - hoursAgo * H).toISOString(), ...(data && { data }) });
const ran = (map) => ({ resultData: { lastNodeExecuted: Object.keys(map).at(-1), runData: Object.fromEntries(Object.entries(map).map(([k, main]) => [k, [{ executionStatus: 'success', data: { main } }]])) } });
const item = (json = { a: 1 }) => ({ json });
const good = ran({ Every: [[item()]], Call: [[item()]], Done: [[item()]] });
const none = ran({ Every: [[item()]], Call: [[]] });
const check = (o) => checkWorkflow({ workflow: wf(), runs: [], samples: [], now: NOW, ...o });
const names = (r) => r.findings.map((f) => f.check);

test('healthy workflow: nothing reported', () => {
  const runs = [0.5, 1.5, 2.5].map((h) => run(h, 'success', good));
  assert.deepEqual(check({ runs, samples: runs }), { findings: [], blind: [] });
});
test('stale schedule', () => {
  assert.deepEqual(names(check({ runs: [run(1.2)] })), [], 'inside the grace period');
  assert.deepEqual(names(check({ runs: [run(5)] })), ['stale']);
  assert.deepEqual(names(check({ runs: [run(0.1, 'success', null, 'manual'), run(5)] })), ['stale'], 'manual runs do not hide it');
});
test('a workflow just edited gets time to run', () => {
  assert.deepEqual(names(check({ workflow: wf({ updatedAt: new Date(NOW - 0.2 * H).toISOString() }), runs: [run(50)] })), []);
});
test('no recorded runs is only a finding when history reaches back far enough', () => {
  assert.deepEqual(names(check({ historyCovers: () => true })), ['no-runs']);
  const r = check({ historyCovers: () => false });
  assert.deepEqual(names(r), []); assert.equal(r.blind.length, 1);
});
test('unsaved successes are a blind spot, not an alarm', () => {
  const r = check({ workflow: wf({ settings: { saveDataSuccessExecution: 'none' } }), historyCovers: () => true });
  assert.deepEqual(names(r), []); assert.equal(r.blind.length, 1);
});
test('switched off', () => {
  const workflow = wf({ active: false, activeVersionId: null });
  assert.deepEqual(names(check({ workflow, runs: [1, 2, 3, 4, 5].map((h) => run(h)) })), ['switched-off']);
  assert.deepEqual(names(check({ workflow, wasActive: true })), ['switched-off']);
  assert.deepEqual(names(check({ workflow })), []);
  assert.deepEqual(names(check({ workflow: wf({ active: false, activeVersionId: undefined }), wasActive: true })), ['switched-off'], 'older n8n');
});
test('hidden error: only trusted on steps set to continue', () => {
  const data = ran({ Every: [[item()]], Call: [[item({ error: { message: 'ECONNREFUSED' } })]], Done: [[item({ error: { message: 'ECONNREFUSED' } })]] });
  const runs = [run(0.5, 'success', data)];
  const continuing = wf({ nodes: [every, call({ onError: 'continueRegularOutput' }), done] });
  assert.deepEqual(names(check({ workflow: continuing, runs, samples: runs })), ['hidden-error']);
  assert.deepEqual(names(check({ workflow: wf({ nodes: [every, call({ continueOnFail: true }), done] }), runs, samples: runs })), ['hidden-error']);
  assert.deepEqual(names(check({ runs, samples: runs })), [], 'an API that returns an error field');
});
test('error branch: silent if nothing is connected, handled if something is', () => {
  const data = ran({ Every: [[item()]], Call: [[], [item({ error: { message: 'x' } })]] });
  const nodes = [every, call({ onError: 'continueErrorOutput' }), done], runs = [run(0.5, 'success', data)];
  assert.deepEqual(names(check({ workflow: wf({ nodes }), runs, samples: runs })), ['hidden-error']);
  const connections = { Every: { main: [to('Call')] }, Call: { main: [[], to('Done')] } };
  assert.deepEqual(names(check({ workflow: wf({ nodes, connections }), runs, samples: runs })), []);
});
test('empty results: change matters more than emptiness', () => {
  const mk = (...d) => d.map((x, i) => run(i + 0.5, 'success', x));
  const sev = (runs) => check({ runs, samples: runs }).findings.map((f) => [f.check, f.severity]);
  assert.deepEqual(sev(mk(none, none, none, good)), [['empty', 'medium']]);
  assert.deepEqual(sev(mk(none, none, none)), [['empty', 'low']]);
  assert.deepEqual(sev(mk(none, none, good)), []);
});
test('redacted or oversized data is never called empty', () => {
  const a = [run(0.5, 'success', { redactionInfo: { isRedacted: true } }), { ...run(1.5), dataTooLargeToDisplay: true, data: {} }];
  const r = check({ runs: a, samples: a });
  assert.deepEqual(names(r), []); assert.match(r.blind[0], /redacted, too large/);
});
test('event workflows: quiet only far outside their own rhythm', () => {
  const workflow = wf({ nodes: [{ name: 'Hook', type: 'n8n-nodes-base.webhook' }] });
  const at = (offset) => Array.from({ length: 12 }, (_, i) => run(offset + i * 2));
  assert.deepEqual(names(check({ workflow, runs: at(5) })), []);
  assert.deepEqual(names(check({ workflow, runs: at(20) })), ['quiet']);
});
test('loud failures are counted', () => {
  const r = check({ runs: [run(0.2, 'error'), run(0.7, 'crashed'), run(0.9)] });
  assert.match(r.findings[0].title, /last 2 recorded runs all failed/);
});
test('error text is scrubbed', () => {
  const s = cleanMessage('GET https://u:p@x.io/a?key=1 for jo@acme.com token=abc Bearer zzz\nstack');
  for (const secret of ['u:p', 'key=1', 'jo@acme', 'abc', 'zzz', 'stack']) assert.ok(!s.includes(secret), s);
});
