// Turns one workflow plus its saved runs into findings. Pure: no network, no clock.
import { expectedGap, grace } from './schedule.js';
import { inspectRun } from './inspect.js';

const PRODUCTION = new Set(['trigger', 'webhook', 'cron', 'error', 'integrated', 'chat', 'evaluation']);
export const isProduction = (e) => PRODUCTION.has(e.mode);
export const isActive = (w) => (w.activeVersionId === undefined ? w.active === true : w.activeVersionId !== null);
const time = (e) => Date.parse(e.startedAt ?? e.stoppedAt ?? '') || 0;
const DAY = 86_400_000;

export function ago(ms) {
  const units = [[DAY, 'day'], [3_600_000, 'hour'], [60_000, 'minute']];
  for (const [size, name] of units) if (ms >= size) { const n = Math.round(ms / size); return `${n} ${name}${n === 1 ? '' : 's'}`; }
  return 'under a minute';
}

/**
 * runs:    recent executions, any status, without data
 * samples: recent successful executions with data
 * historyCovers(ms): true if the instance still holds runs older than that
 */
export function checkWorkflow({ workflow, runs, samples, now, wasActive = false, historyCovers = () => false }) {
  const findings = [], blind = [];
  const add = (check, severity, title, evidence) => findings.push({ check, severity, title, evidence });
  const live = runs.filter(isProduction).filter(time).sort((a, b) => time(b) - time(a));
  const last = live[0];

  if (!isActive(workflow)) {
    if (last && (wasActive || live.length >= 5)) {
      add('switched-off', 'high', 'Switched off after running in production',
        `Last ran ${ago(now - time(last))} ago; ${live.length} recent production run${live.length === 1 ? '' : 's'} on record. Ignore this if it was retired on purpose.`);
    } else if (wasActive) {
      add('switched-off', 'high', 'Switched off since the last check', 'It was active the last time quietfail looked.');
    }
    return { findings, blind };
  }

  const version = workflow.activeVersion?.nodes ? workflow.activeVersion : workflow;
  const nodes = version.nodes ?? [];
  const schedule = expectedGap(nodes);
  const successesHidden = workflow.settings?.saveDataSuccessExecution === 'none';
  const liveSince = Math.max(...[workflow.activeVersion?.createdAt, workflow.updatedAt].map((t) => Date.parse(t ?? '') || 0));

  // 1. Has it gone silent?
  if (successesHidden) {
    blind.push('Successful runs are not saved for this workflow, so silence and empty results cannot be judged.');
  } else if (schedule?.gap) {
    const limit = schedule.gap + grace(schedule.gap);
    const silentSince = Math.max(last ? time(last) : 0, liveSince);
    if (now - silentSince > limit) {
      const should = `Its schedule never leaves more than ${ago(schedule.gap)} between runs`;
      const changed = liveSince > (last ? time(last) : 0) ? ` It was last changed ${ago(now - liveSince)} ago.` : '';
      if (last && live.some((e) => e.status === 'success')) {
        add('stale', 'high', 'Scheduled runs have stopped', `${should}, but the last recorded run was ${ago(now - time(last))} ago.${changed}`);
      } else if (!last && historyCovers(limit)) {
        add('no-runs', 'high', 'Active, but has no recorded runs', `${should}, and this n8n keeps history further back than that.${changed}`);
      } else {
        blind.push('No recent runs on record, but n8n may not be saving or keeping them that long, so this may be fine.');
      }
    }
  } else if (live.length >= 11) {
    const gaps = live.slice(1).map((e, i) => time(live[i]) - time(e));
    const longest = Math.max(...gaps), silence = now - Math.max(time(last), liveSince);
    if (silence > Math.max(3 * longest, 3_600_000)) {
      add('quiet', 'low', 'Unusually quiet',
        `Nothing for ${ago(silence)}; the longest pause across its last ${live.length} runs was ${ago(longest)}. It waits for outside events, so check that the source still sends them.`);
    }
  }

  // 2. Is it failing in the open? (not silent, but a clean report would mislead)
  const finished = live.filter((e) => ['success', 'error', 'crashed'].includes(e.status));
  const streak = finished.findIndex((e) => e.status === 'success');
  const failed = streak === -1 ? finished.length : streak;
  if (failed > 0) {
    add('failing', 'high', failed === 1 ? 'The latest run failed' : `The last ${failed} recorded runs all failed`, `Most recent failure ${ago(now - time(finished[0]))} ago (run ${finished[0].id}).`);
  }

  // 3. Did "successful" runs really succeed?
  const looked = samples.filter(isProduction).sort((a, b) => time(b) - time(a)).map((e) => ({ id: e.id, at: time(e), ...inspectRun(e, version) }));
  const readable = looked.filter((r) => r.readable);
  if (looked.length && !readable.length) {
    blind.push(`Run contents could not be read (${[...new Set(looked.map((r) => r.why))].join(', ')}), so hidden errors and empty results cannot be judged.`);
  }
  const bad = readable.filter((r) => r.errors.length);
  if (bad.length) {
    const { node, message } = bad[0].errors[0];
    add('hidden-error', bad[0] === readable[0] ? 'high' : 'medium', `"${node}" failed inside runs marked successful`,
      `${bad.length} of ${readable.length} successful runs checked, latest ${ago(now - bad[0].at)} ago (run ${bad[0].id}): ${message}`);
  }
  const emptyStreak = (() => { const i = readable.findIndex((r) => !r.empty); return i === -1 ? readable.length : i; })();
  if (emptyStreak >= 3) {
    const where = readable[0].stoppedAt ? ` Runs end at "${readable[0].stoppedAt}" with no items.` : '';
    if (emptyStreak < readable.length) {
      add('empty', 'medium', 'Runs succeed but have stopped producing anything', `The last ${emptyStreak} runs checked produced no items; earlier ones did.${where}`);
    } else {
      add('empty', 'low', 'Every run checked produced nothing', `${emptyStreak} of ${emptyStreak} runs.${where} Fine if there was simply nothing to do.`);
    }
  }
  return { findings, blind };
}
