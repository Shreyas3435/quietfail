// Works out the longest silence a workflow's schedule allows.
// Using the LONGEST gap keeps this independent of time zones and avoids
// crying wolf at weekends, at the cost of noticing some misses later.
const S = 1000, M = 60 * S, H = 60 * M, D = 24 * H;
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const ALIASES = {
  '@yearly': '0 0 1 1 *', '@annually': '0 0 1 1 *', '@monthly': '0 0 1 * *',
  '@weekly': '0 0 * * 0', '@daily': '0 0 * * *', '@midnight': '0 0 * * *', '@hourly': '0 * * * *',
};

function field(text, min, max, names = [], nameBase = 0) {
  const num = (s) => {
    const i = names.indexOf(s.toUpperCase());
    if (i >= 0) return i + nameBase;
    if (!/^\d+$/.test(s)) throw new Error(`bad cron value ${s}`);
    return Number(s);
  };
  const set = new Set();
  for (const part of text.split(',')) {
    const [range, stepText] = part.split('/');
    const step = stepText === undefined ? 1 : Number(stepText);
    if (!Number.isInteger(step) || step < 1) throw new Error('bad cron step');
    let lo, hi;
    if (range === '*' || range === '?') [lo, hi] = [min, max];
    else if (range.includes('-')) [lo, hi] = range.split('-').map(num);
    else { lo = num(range); hi = stepText === undefined ? lo : max; }
    if (lo < min || hi > max || lo > hi) throw new Error('cron value out of range');
    for (let v = lo; v <= hi; v += step) set.add(v);
  }
  return set;
}

/** Longest gap between two firings of a cron expression, in ms; null if it can't be worked out. */
export function cronMaxGap(expression) {
  try {
    let parts = (ALIASES[expression.trim().toLowerCase()] ?? expression).trim().split(/\s+/);
    if (parts.length === 6) parts = parts.slice(1); // seconds never change the longest gap by a minute
    if (parts.length !== 5) return null;
    const [mi, ho, dom, mo, dow] = parts;
    const minutes = field(mi, 0, 59), hours = field(ho, 0, 23), doms = field(dom, 1, 31);
    const months = field(mo, 1, 12, MONTHS, 1);
    const dows = new Set([...field(dow, 0, 7, DAYS)].map((d) => d % 7));
    const any = (t) => t.startsWith('*') || t === '?';
    const times = [];
    for (const h of [...hours].sort((a, b) => a - b)) for (const m of [...minutes].sort((a, b) => a - b)) times.push(h * H + m * M);
    let previous = null, longest = 0, count = 0;
    const start = Date.UTC(2025, 0, 1);
    for (let i = 0; i < 1100; i++) {
      const day = new Date(start + i * D);
      if (!months.has(day.getUTCMonth() + 1)) continue;
      const inDom = doms.has(day.getUTCDate()), inDow = dows.has(day.getUTCDay());
      if (!(any(dom) || any(dow) ? inDom && inDow : inDom || inDow)) continue;
      for (const t of times) {
        const at = day.getTime() + t;
        if (previous !== null) longest = Math.max(longest, at - previous);
        previous = at; count++;
      }
    }
    return count > 1 ? longest : null;
  } catch { return null; }
}

function ruleGap(rule) {
  const n = (v, fallback) => (v === undefined ? fallback : Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : NaN);
  let gap;
  switch (rule.field ?? 'days') {
    case 'seconds': gap = n(rule.secondsInterval, 30) * S; break;
    case 'minutes': gap = n(rule.minutesInterval, 5) * M; break;
    case 'hours': gap = n(rule.hoursInterval, 1) * H; break;
    case 'days': gap = n(rule.daysInterval, 1) * D; break;
    case 'weeks': {
      const every = n(rule.weeksInterval, 1);
      const days = Array.isArray(rule.triggerAtDay) ? [...new Set(rule.triggerAtDay.map(Number))].sort((a, b) => a - b) : [];
      gap = every * 7 * D;
      if (every === 1 && days.length > 1) gap = Math.max(...days.map((d, i) => (i ? d - days[i - 1] : d + 7 - days.at(-1)))) * D;
      break;
    }
    case 'months': gap = n(rule.monthsInterval, 1) * 31 * D; break;
    case 'cronExpression': gap = typeof rule.expression === 'string' ? cronMaxGap(rule.expression.replace(/^=/, '')) : null; break;
    default: gap = null;
  }
  return Number.isFinite(gap) ? gap : null;
}

/** null: no schedule. {gap: null}: has a schedule we can't read. {gap: ms}: longest normal silence. */
export function expectedGap(nodes) {
  const triggers = nodes.filter((n) => !n.disabled && /\.(scheduleTrigger|cron|interval)$/.test(n.type));
  if (!triggers.length) return null;
  const gaps = triggers.flatMap((t) => {
    if (!t.type.endsWith('.scheduleTrigger')) return [null];
    const rules = t.parameters?.rule?.interval;
    return Array.isArray(rules) && rules.length ? rules.map(ruleGap) : [D];
  }).filter((g) => g !== null);
  return { gap: gaps.length ? Math.min(...gaps) : null };
}

/** Extra patience on top of the longest gap: 25%, at least 2 minutes, at most 6 hours. */
export const grace = (gap) => Math.max(2 * M, Math.min(gap / 4, 6 * H));
