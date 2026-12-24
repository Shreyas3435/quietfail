// Read-only client for the n8n public API. It only ever sends GET requests.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

const HINTS = {
  401: 'the API key was rejected',
  403: 'the API key lacks a scope (it needs workflow:list and execution:list)',
  404: 'no n8n public API at this address (check the URL, or whether the API is disabled)',
};

export function createClient({ url, apiKey, timeoutMs = 30_000, retries = 3, fetchImpl = fetch, wait = sleep }) {
  const base = url.replace(/\/+$/, '').replace(/\/api\/v1$/, '') + '/api/v1';

  async function get(path, params = {}) {
    const u = new URL(base + path);
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) u.searchParams.set(k, String(v));
    for (let attempt = 0; ; attempt++) {
      let res;
      try {
        res = await fetchImpl(u, {
          method: 'GET',
          headers: { 'X-N8N-API-KEY': apiKey, accept: 'application/json' },
          redirect: 'error', // never forward the key to another host
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (e) {
        if (attempt < retries) { await wait(500 * 2 ** attempt); continue; }
        throw new ApiError(`could not reach n8n: ${e.cause?.code ?? e.cause?.message ?? e.message}`);
      }
      if ((res.status === 429 || res.status >= 500) && attempt < retries) {
        const after = Number(res.headers.get('retry-after'));
        await wait(Number.isFinite(after) && after > 0 ? Math.min(after, 60) * 1000 : 500 * 2 ** attempt);
        continue;
      }
      if (!res.ok) throw new ApiError(HINTS[res.status] ?? `n8n answered HTTP ${res.status}`, res.status);
      try { return await res.json(); } catch { throw new ApiError('n8n did not return JSON (is this the right URL?)'); }
    }
  }

  return {
    async workflows() {
      const out = [];
      let cursor;
      do {
        const page = await get('/workflows', { limit: 100, cursor });
        if (!Array.isArray(page.data)) throw new ApiError('unexpected answer from n8n (is this the right URL?)');
        out.push(...page.data);
        cursor = page.nextCursor;
      } while (cursor);
      return out;
    },
    async executions(params) {
      return (await get('/executions', params)).data ?? [];
    },
  };
}
