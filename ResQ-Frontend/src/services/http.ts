import { apiConfigured, env } from '../config/env';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) { super(message); this.name = 'ApiError'; }
  get isNetwork() { return this.code === 'NETWORK' || this.code === 'TIMEOUT'; }
  get isAuth() { return this.status === 401; }
}

type Hooks = { getToken: (force: boolean) => Promise<string | null>; onSessionExpired: () => void };
let hooks: Hooks = { getToken: async () => null, onSessionExpired: () => {} };
/** AuthProvider wires Firebase tokens and the "session expired" reaction in here. */
let configured = false;
export const configureHttp = (h: Hooks) => { hooks = h; configured = true; };
/** false in a background task started without the app's UI (then the task wires Firebase tokens itself). */
export const httpConfigured = () => configured;

export type RequestOptions = {
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined>;
  /** safe to repeat (GET, or carries an idempotency key such as clientEventId) */
  idempotent?: boolean;
  timeoutMs?: number;
  public?: boolean;
};

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const qs = (q?: RequestOptions['query']) => {
  if (!q) return '';
  const p = Object.entries(q).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  return p.length ? `?${p.join('&')}` : '';
};

async function once(method: string, url: string, opts: RequestOptions, token: string | null): Promise<Response> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.timeoutMs ?? 15000);
  try {
    return await fetch(url, {
      method, signal: ctl.signal,
      headers: { Accept: 'application/json', ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch (e: any) {
    throw new ApiError(0, e?.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK', e?.name === 'AbortError' ? 'The server took too long to respond.' : 'Cannot reach ResQ servers. Check your connection.');
  } finally { clearTimeout(timer); }
}

async function parse(res: Response): Promise<{ data?: any; error?: any }> {
  const text = await res.text();
  let json: any; try { json = text ? JSON.parse(text) : undefined; } catch { json = undefined; }
  return res.ok ? { data: json && 'data' in json ? json.data : json } : { error: json ?? {} };
}

export async function request<T>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, opts: RequestOptions = {}): Promise<T> {
  if (!apiConfigured()) throw new ApiError(0, 'CONFIG', 'ResQ has no server address configured (EXPO_PUBLIC_API_URL is not set).');
  const url = `${env.apiUrl}/api/v1${path}${qs(opts.query)}`;
  const retries = opts.idempotent || method === 'GET' ? 2 : 0;
  let refreshed = false;
  let fresh: string | null = null;           // token obtained by a forced refresh; used for the retry

  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      const token = opts.public ? null : fresh ?? (await hooks.getToken(false));
      if (!opts.public && !token) throw new ApiError(401, 'AUTH_MISSING_TOKEN', 'You are signed out. Please log in again.');
      res = await once(method, url, opts, token);
    } catch (e) {
      if (e instanceof ApiError && e.isNetwork && attempt < retries) { await sleep(300 * 3 ** attempt); continue; }
      throw e;
    }
    const { data, error } = await parse(res);
    if (!error) return data as T;

    const code = String(error.code ?? '');
    if (res.status === 401 && !opts.public) {
      if (!refreshed && code !== 'AUTH_TOKEN_REVOKED') {       // expired token: force a fresh one, retry once
        refreshed = true;
        try { fresh = await hooks.getToken(true); if (fresh) { attempt--; continue; } } catch { /* fall through */ }
      }
      hooks.onSessionExpired();
      throw new ApiError(401, code || 'UNAUTHORIZED', 'Your session has ended. Please log in again.');
    }
    if (res.status >= 500 && res.status !== 501 && attempt < retries) { await sleep(300 * 3 ** attempt); continue; }
    throw new ApiError(res.status, code || 'ERROR', error.message ?? 'Something went wrong.', error.active ?? error.details);
  }
}
export const http = {
  get: <T>(p: string, o?: RequestOptions) => request<T>('GET', p, o),
  post: <T>(p: string, body?: unknown, o?: RequestOptions) => request<T>('POST', p, { ...o, body: body ?? {} }),
  put: <T>(p: string, body?: unknown, o?: RequestOptions) => request<T>('PUT', p, { ...o, body: body ?? {} }),
  patch: <T>(p: string, body?: unknown, o?: RequestOptions) => request<T>('PATCH', p, { ...o, body: body ?? {} }),
  del: <T>(p: string, o?: RequestOptions) => request<T>('DELETE', p, o),
};
