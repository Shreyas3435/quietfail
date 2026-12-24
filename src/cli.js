#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { auditInstance } from './audit.js';
import { summarise, toHtml, toMessage, toText } from './report.js';
import { fresh, loadState, nextState, saveState } from './state.js';

const HELP = `quietfail: find n8n workflows that look green but stopped doing their job

  One n8n:       QUIETFAIL_API_KEY=... quietfail --url https://n8n.example.com
  Many clients:  quietfail --config quietfail.json

  --html FILE    write a report you can forward
  --json         print machine-readable results
  --sample N     successful runs to look inside per workflow (default 10, max 50)
  --state FILE   where to remember the last check (default ~/.quietfail/state.json)
  --no-state     remember nothing
  --help, --version

  To alert Slack, Discord or any webhook about NEW problems, set
  QUIETFAIL_NOTIFY_URL. Exit codes: 0 fine, 1 something to fix now, 2 could not check.
  The API key needs only the workflow:list and execution:list scopes.`;

async function readInstances(values) {
  if (values.config && values.url) throw new Error('use either --url or --config, not both');
  let list;
  if (values.config) {
    let parsed;
    try { parsed = JSON.parse(await readFile(values.config, 'utf8')); } catch (e) { throw new Error(`cannot read ${values.config}: ${e.message}`); }
    list = parsed.instances;
    if (!Array.isArray(list) || !list.length) throw new Error(`${values.config} needs a non-empty "instances" list`);
  } else if (values.url) list = [{ url: values.url, apiKeyEnv: 'QUIETFAIL_API_KEY' }];
  else throw new Error('give --url or --config (see --help)');

  return list.map((it, i) => {
    let u;
    try { u = new URL(it.url); } catch { throw new Error(`instance ${i + 1}: "${it.url}" is not a URL`); }
    if (!['http:', 'https:'].includes(u.protocol)) throw new Error(`instance ${i + 1}: use an http(s) address`);
    if (u.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) {
      console.error(`warning: ${u.host} uses plain http, so its API key travels unencrypted`);
    }
    if (it.apiKey) throw new Error(`instance ${i + 1}: keep keys out of the file; set "apiKeyEnv" to an environment variable name`);
    const apiKey = process.env[it.apiKeyEnv ?? ''];
    if (!apiKey) throw new Error(`instance ${i + 1}: environment variable ${it.apiKeyEnv ?? '(apiKeyEnv missing)'} is not set`);
    return { name: it.name ?? u.host, url: u.origin + u.pathname.replace(/\/+$/, ''), apiKey };
  });
}

async function notify(url, items) {
  const text = toMessage(items);
  const discord = /(^|\.)discord(app)?\.com$/.test(new URL(url).hostname);
  const res = await fetch(url, {
    method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(15_000),
    body: JSON.stringify(discord ? { content: text, allowed_mentions: { parse: [] } } : { text }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}

async function main() {
  const { values } = parseArgs({ options: {
    url: { type: 'string' }, config: { type: 'string' }, html: { type: 'string' }, json: { type: 'boolean' },
    sample: { type: 'string', default: '10' }, state: { type: 'string' }, 'no-state': { type: 'boolean' },
    help: { type: 'boolean', short: 'h' }, version: { type: 'boolean' },
  } });
  if (values.help) return console.log(HELP), 0;
  if (values.version) return console.log(JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')).version), 0;
  const sample = Number(values.sample);
  if (!Number.isInteger(sample) || sample < 1 || sample > 50) throw new Error('--sample must be 1 to 50');

  const instances = await readInstances(values);
  const statePath = resolve(values.state ?? join(homedir(), '.quietfail', 'state.json'));
  const state = values['no-state'] ? { instances: {} } : await loadState(statePath);
  const results = [];
  for (const it of instances) results.push(await auditInstance(it, { sample, previous: state.instances?.[it.url] }));

  console.log(values.json ? JSON.stringify({ checkedAt: new Date().toISOString(), summary: summarise(results), instances: results }, null, 2)
    : toText(results, Boolean(process.stdout.isTTY && !process.env.NO_COLOR)));
  if (values.html) { await writeFile(values.html, toHtml(results)); console.error(`Report written to ${values.html}`); }

  const s = summarise(results);
  const news = fresh(state, results);
  let code = s.unchecked ? 2 : s.high ? 1 : 0;
  if (process.env.QUIETFAIL_NOTIFY_URL && news.length) {
    try { await notify(process.env.QUIETFAIL_NOTIFY_URL, news); }
    catch (e) { // leave the state alone so the next run tries again
      console.error(`Could not send the alert (${e.message}); it will be retried next time.`);
      return 2;
    }
  }
  if (!values['no-state']) await saveState(statePath, nextState(state, results));
  return code;
}

main().then((code) => { process.exitCode = code; }, (e) => { console.error(`quietfail: ${e.message}`); process.exitCode = 2; });
