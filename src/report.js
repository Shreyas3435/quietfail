const ORDER = { high: 0, medium: 1, low: 2 };
const LABEL = { high: 'Fix now', medium: 'Look into', low: 'Worth a glance' };
const rank = (w) => Math.min(...w.findings.map((f) => ORDER[f.severity]));

export function summarise(results) {
  const all = results.flatMap((r) => r.workflows);
  return {
    checked: all.filter((w) => w.active && !w.error).length,
    affected: all.filter((w) => w.findings.length).length,
    high: all.flatMap((w) => w.findings).filter((f) => f.severity === 'high').length,
    unchecked: all.filter((w) => w.error).length + results.filter((r) => r.error).length,
  };
}
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const healthy = (r) => r.workflows.filter((w) => w.active && !w.findings.length && !w.error && !w.blind.length);

// Workflow names come from other people's servers: strip control characters before printing.
const plain = (s) => String(s).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ');

export function toText(results, color = false) {
  const c = (code, s) => (color ? `\u001b[${code}m${s}\u001b[0m` : s);
  const tone = { high: 31, medium: 33, low: 36 };
  const out = [];
  for (const r of results) {
    out.push('', c(1, plain(r.name)));
    if (r.error) { out.push(`  ${c(31, 'NOT CHECKED')}  ${r.error}`); continue; }
    for (const w of r.workflows.filter((w) => w.findings.length).sort((a, b) => rank(a) - rank(b))) {
      out.push(`  ${plain(w.name)}`);
      for (const f of [...w.findings].sort((a, b) => ORDER[a.severity] - ORDER[b.severity])) {
        out.push(`    ${c(tone[f.severity], LABEL[f.severity])}: ${plain(f.title)}`, `      ${plain(f.evidence)}`);
      }
    }
    for (const w of r.workflows) for (const note of w.error ? [`Could not be checked: ${w.error}`] : w.blind) out.push(`  ${plain(w.name)}`, `    ${c(2, 'Blind spot: ' + note)}`);
    out.push(c(2, `  ${plural(healthy(r).length, 'active workflow')} with nothing to report`));
  }
  const s = summarise(results);
  out.push('', `${plural(s.checked, 'active workflow')} checked, ${s.affected} with findings, ${s.high} to fix now.`);
  if (s.unchecked) out.push(`${s.unchecked} could not be checked.`);
  return out.join('\n').trimStart();
}

const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

export function toHtml(results, now = Date.now()) {
  const s = summarise(results);
  const headline = s.high ? `${plural(s.high, 'problem')} to fix now`
    : s.unchecked ? 'Some workflows could not be checked'
    : s.affected ? 'Nothing urgent, a few things to look at' : 'No silent failures found';
  const card = (w) => `<article><h3>${esc(w.name)}</h3>${[...w.findings].sort((a, b) => ORDER[a.severity] - ORDER[b.severity])
    .map((f) => `<div class="f ${f.severity}"><span class="tag">${LABEL[f.severity]}</span><div><strong>${esc(f.title)}</strong><p>${esc(f.evidence)}</p></div></div>`).join('')}</article>`;
  const section = (r) => {
    if (r.error) return `<section><h2>${esc(r.name)}</h2><p class="err">Not checked: ${esc(r.error)}</p></section>`;
    const hit = r.workflows.filter((w) => w.findings.length).sort((a, b) => rank(a) - rank(b));
    const blind = r.workflows.flatMap((w) => (w.error ? [`Could not be checked: ${w.error}`] : w.blind).map((n) => [w.name, n]));
    const ok = healthy(r);
    return `<section><h2>${esc(r.name)}</h2>${hit.map(card).join('') || '<p class="ok">Nothing to report.</p>'}
${blind.length ? `<h4>What could not be judged</h4><ul>${blind.map(([n, t]) => `<li><strong>${esc(n)}</strong>: ${esc(t)}</li>`).join('')}</ul>` : ''}
${ok.length ? `<h4>${plural(ok.length, 'active workflow')} with nothing to report</h4><p class="names">${ok.map((w) => esc(w.name)).join(', ')}</p>` : ''}</section>`;
  };
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>Automation health report</title><style>
:root{--bg:#f6f7f4;--card:#fff;--ink:#1c2420;--soft:#59635d;--line:#dce0da;--high:#a92b1d;--medium:#855700;--low:#24627a;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--bg:#141916;--card:#1d2420;--ink:#e9eeea;--soft:#a3aea7;--line:#333d37;--high:#ff9d8f;--medium:#f0bd5c;--low:#86c8e0}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,sans-serif}main{max-width:760px;margin:auto;padding:40px 20px}
h1{font-size:30px;line-height:1.2;margin:0 0 8px}h2{font-size:21px;margin:40px 0 12px;padding-bottom:8px;border-bottom:1px solid var(--line)}h3{font-size:17px;margin:0 0 4px}h4{font-size:15px;margin:24px 0 4px}
p{margin:4px 0}.meta,.names,ul,.f p{color:var(--soft)}article{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:16px;margin:12px 0;break-inside:avoid}
.f{display:grid;grid-template-columns:112px 1fr;gap:12px;padding-top:8px}.tag{font-weight:600;font-size:14px;line-height:24px}.high .tag,.err{color:var(--high)}.medium .tag{color:var(--medium)}.low .tag{color:var(--low)}
.f p,li,.names{overflow-wrap:anywhere;font-size:15px}ul{padding-left:20px}@media(max-width:520px){.f{grid-template-columns:1fr;gap:0}}
</style></head><body><main><h1>${headline}</h1><p class="meta">${plural(s.checked, 'active workflow')} checked on ${new Date(now).toISOString().slice(0, 16).replace('T', ' ')} UTC${s.unchecked ? `; ${s.unchecked} could not be checked` : ''}</p>
${results.map(section).join('\n')}</main></body></html>`;
}

export function toMessage(items) {
  const clean = (s) => plain(s).replace(/[<>@]/g, '');
  const lines = items.map((f) => `• ${clean(f.instance)} / ${clean(f.workflow)}: ${clean(f.title)}`);
  const shown = lines.slice(0, 12);
  if (lines.length > shown.length) shown.push(`…and ${lines.length - shown.length} more`);
  return `quietfail found ${plural(items.length, 'new problem')}\n${shown.join('\n')}`.slice(0, 1900);
}
