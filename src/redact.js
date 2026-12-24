// Reports get forwarded to clients, so error text is trimmed and scrubbed first.
export function cleanMessage(message, max = 160) {
  let s = String(message ?? '').split('\n')[0];
  s = s
    .replace(/(https?:\/\/)[^\s/@]+@/gi, '$1***@')
    .replace(/(https?:\/\/[^\s?#"']+)[?#][^\s"']*/gi, '$1?***')
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '***@***')
    .replace(/\b(Bearer|Basic)\s+[\w.~+/=-]+/gi, '$1 ***')
    .replace(/\b(api[-_ ]?key|token|secret|password|authorization)\b(["']?\s*[:=]\s*["']?)[^\s"',;]+/gi, '$1$2***')
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '***');
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}
