import { createClient } from './api.js';
import { checkWorkflow, isActive } from './checks.js';

async function pool(items, size, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]); }
  }));
  return out;
}

export async function auditInstance(instance, { now = Date.now(), previous = {}, sample = 10, client } = {}) {
  const api = client ?? createClient(instance);
  const result = { name: instance.name, url: instance.url, error: null, workflows: [] };
  let list;
  try { list = (await api.workflows()).filter((w) => !w.isArchived); } catch (e) { result.error = e.message; return result; }

  // Does this n8n still hold any run older than `ms`? Answers are cached per limit.
  const cache = new Map();
  const covers = (ms) => {
    if (!cache.has(ms)) {
      cache.set(ms, api.executions({ startedBefore: new Date(now - ms).toISOString(), limit: 1 })
        .then((r) => r.length > 0 && Date.parse(r[0].startedAt) <= now - ms, () => false));
    }
    return cache.get(ms);
  };

  result.workflows = await pool(list, 3, async (workflow) => {
    const row = { id: workflow.id, name: workflow.name, active: isActive(workflow), findings: [], blind: [], error: null };
    try {
      const runs = await api.executions({ workflowId: workflow.id, limit: 100 });
      const samples = row.active && runs.some((e) => e.status === 'success')
        ? await api.executions({ workflowId: workflow.id, status: 'success', includeData: true, limit: sample }) : [];
      const args = { workflow, runs, samples, now, wasActive: previous[workflow.id]?.active === true };
      // Dry run first, only to learn which history window (if any) the check asks about.
      let asked = null;
      checkWorkflow({ ...args, historyCovers: (ms) => { asked = ms; return false; } });
      const answer = asked === null ? false : await covers(asked);
      Object.assign(row, checkWorkflow({ ...args, historyCovers: () => answer }));
    } catch (e) { row.error = e.message; }
    return row;
  });
  return result;
}
