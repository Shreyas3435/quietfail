// Looks inside one saved run that n8n reported as successful.
import { cleanMessage } from './redact.js';

const text = (e) => {
  if (typeof e === 'string') return e;
  if (e && typeof e === 'object') return e.message ?? e.description ?? e.name ?? 'error';
  return e === true ? 'error' : null;
};

/**
 * Returns { readable:false, why } or
 * { readable:true, errors:[{node,message}], empty, stoppedAt }.
 */
export function inspectRun(execution, fallbackWorkflow) {
  if (execution.dataTooLargeToDisplay) return { readable: false, why: 'too large' };
  const data = execution.data;
  if (data?.redactionInfo?.isRedacted) return { readable: false, why: 'redacted' };
  const runData = data?.resultData?.runData;
  if (!runData || !Object.keys(runData).length) return { readable: false, why: 'no saved data' };

  const wf = execution.workflowData?.nodes ? execution.workflowData : fallbackWorkflow;
  const nodes = new Map((wf.nodes ?? []).map((n) => [n.name, n]));
  const targets = (name, i) => wf.connections?.[name]?.main?.[i] ?? [];

  const errors = new Map();
  let delivered = false;

  for (const [name, runs] of Object.entries(runData)) {
    const node = nodes.get(name);
    // n8n marks a step "success" even when it failed and was told to continue;
    // the error then only exists as an `error` field on the output items.
    // Only trust that field on steps with such a setting: ordinary APIs return `error` keys too.
    const continues = node?.continueOnFail === true || ['continueRegularOutput', 'continueErrorOutput'].includes(node?.onError);
    for (const run of runs ?? []) {
      const outputs = run?.data?.main ?? [];
      // The error output is the last one; if something is connected to it, the failure is handled.
      const errorOutput = node?.onError === 'continueErrorOutput' ? Math.max(1, outputs.length - 1) : -1;
      const handled = errorOutput >= 0 && targets(name, errorOutput).length > 0;
      if ((run?.error || run?.executionStatus === 'error') && !handled) errors.set(name, text(run.error) ?? 'error');
      outputs.forEach((items, i) => {
        if (!items?.length) return;
        const failed = continues ? items.filter((it) => text(it?.error ?? it?.json?.error)) : [];
        if (failed.length && !(i === errorOutput && handled)) errors.set(name, text(failed[0].error ?? failed[0].json.error));
        if (failed.length < items.length && targets(name, i).length === 0) delivered = true;
      });
      // AI sub-nodes and similar deliver through non-main outputs; they are not a dead end.
    }
  }
  return {
    readable: true,
    errors: [...errors].map(([node, message]) => ({ node, message: cleanMessage(message) })),
    empty: !delivered && errors.size === 0,
    stoppedAt: data.resultData.lastNodeExecuted ?? null,
  };
}
