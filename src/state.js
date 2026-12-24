import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export async function loadState(path) {
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return { instances: {} }; throw new Error(`cannot read state file ${path}: ${e.message}`); }
}

export function nextState(state, results) {
  const instances = { ...state.instances };
  for (const r of results) {
    if (r.error) continue; // unreachable: keep what we knew
    const before = instances[r.url] ?? {};
    instances[r.url] = Object.fromEntries(r.workflows.map((w) => [w.id,
      w.error ? before[w.id] ?? { active: w.active, checks: [] } : { active: w.active, checks: w.findings.map((f) => f.check) }]));
  }
  return { version: 1, instances };
}

/** Findings that were not there last time. */
export function fresh(state, results) {
  return results.flatMap((r) => r.workflows.flatMap((w) => {
    const seen = new Set(state.instances?.[r.url]?.[w.id]?.checks ?? []);
    return w.findings.filter((f) => f.severity !== 'low' && !seen.has(f.check)).map((f) => ({ instance: r.name, workflow: w.name, ...f }));
  }));
}

export async function saveState(path, state) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(`${path}.tmp`, JSON.stringify(state), { mode: 0o600 });
  await rename(`${path}.tmp`, path);
}
