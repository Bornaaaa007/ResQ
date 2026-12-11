process.env.EXPO_PUBLIC_API_URL = 'https://api.example.test/';
import { ApiError, configureHttp, http } from '../src/services/http';

const res = (status: number, body: unknown) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) }) as unknown as Response;
let calls: { url: string; init: any }[];
const mockFetch = (...responses: (Response | Error)[]) => {
  calls = []; let i = 0;
  (global as any).fetch = jest.fn(async (url: string, init: any) => { calls.push({ url, init }); const r = responses[Math.min(i++, responses.length - 1)]; if (r instanceof Error) throw r; return r; });
};
let expired: jest.Mock; const tokens: string[] = [];
beforeEach(() => { tokens.length = 0; expired = jest.fn(); configureHttp({ getToken: async (force) => { tokens.push(force ? 'fresh' : 'cached'); return force ? 'TOKEN_2' : 'TOKEN_1'; }, onSessionExpired: expired }); jest.useRealTimers(); });

describe('http client', () => {
  it('attaches the Firebase ID token, unwraps {data}, builds the versioned URL', async () => {
    mockFetch(res(200, { data: { ok: true } }));
    expect(await http.get('/contacts', { query: { a: 1, b: undefined, c: 'x y' } })).toEqual({ ok: true });
    expect(calls[0].url).toBe('https://api.example.test/api/v1/contacts?a=1&c=x%20y');
    expect(calls[0].init.headers.Authorization).toBe('Bearer TOKEN_1');
  });
  it('sends JSON bodies', async () => { mockFetch(res(201, { data: { id: 1 } })); await http.post('/contacts', { name: 'A' }); expect(calls[0].init.body).toBe('{"name":"A"}'); expect(calls[0].init.headers['Content-Type']).toBe('application/json'); });
  it('on an expired token it refreshes ONCE and retries', async () => {
    mockFetch(res(401, { code: 'AUTH_TOKEN_EXPIRED', message: 'x' }), res(200, { data: 1 }));
    expect(await http.get('/x')).toBe(1);
    expect(tokens).toEqual(['cached', 'fresh']); expect(calls[1].init.headers.Authorization).toBe('Bearer TOKEN_2'); expect(expired).not.toHaveBeenCalled();
  });
  it('ends the session when the refreshed token is still rejected', async () => {
    mockFetch(res(401, { code: 'AUTH_INVALID_TOKEN', message: 'x' }));
    await expect(http.get('/x')).rejects.toMatchObject({ status: 401 }); expect(expired).toHaveBeenCalledTimes(1);
  });
  it('a revoked session ends immediately without a refresh attempt', async () => {
    mockFetch(res(401, { code: 'AUTH_TOKEN_REVOKED', message: 'x' }));
    await expect(http.get('/x')).rejects.toBeInstanceOf(ApiError); expect(tokens).toEqual(['cached']); expect(expired).toHaveBeenCalledTimes(1);
  });
  it('signed-out requests fail locally without calling the network', async () => {
    configureHttp({ getToken: async () => null, onSessionExpired: expired }); mockFetch(res(200, {}));
    await expect(http.get('/x')).rejects.toMatchObject({ code: 'AUTH_MISSING_TOKEN' }); expect(global.fetch).not.toHaveBeenCalled();
  });
  it('network failure is a typed error, never mock data; GET retries, plain POST does not', async () => {
    mockFetch(new TypeError('Network request failed'), new TypeError('Network request failed'), res(200, { data: 'ok' }));
    expect(await http.get('/x')).toBe('ok'); expect(calls).toHaveLength(3);
    mockFetch(new TypeError('Network request failed'));
    await expect(http.post('/contacts', {})).rejects.toMatchObject({ code: 'NETWORK', isNetwork: true }); expect(calls).toHaveLength(1);
  });
  it('idempotent POSTs (SOS / reports) are retried safely', async () => {
    mockFetch(new TypeError('Network request failed'), res(201, { data: 'created' }));
    expect(await http.post('/sos', { clientEventId: 'e' }, { idempotent: true })).toBe('created'); expect(calls).toHaveLength(2);
  });
  it('surfaces server error codes and the active SOS on 409', async () => {
    mockFetch(res(409, { code: 'SOS_ALREADY_ACTIVE', message: 'open', details: 'id', active: { sosId: 's1' } }));
    await expect(http.post('/sos', {})).rejects.toMatchObject({ status: 409, code: 'SOS_ALREADY_ACTIVE', details: { sosId: 's1' } });
  });
  it('retries 5xx on idempotent calls then gives the server message', async () => {
    mockFetch(res(503, { code: 'X', message: 'down' }), res(503, { code: 'X', message: 'down' }), res(503, { code: 'X', message: 'down' }));
    await expect(http.get('/x')).rejects.toMatchObject({ status: 503, message: 'down' }); expect(calls).toHaveLength(3);
  });
  it('times out', async () => {
    (global as any).fetch = jest.fn((_u: string, init: any) => new Promise((_r, rej) => init.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })))));
    await expect(http.post('/x', {}, { timeoutMs: 20 })).rejects.toMatchObject({ code: 'TIMEOUT' });
  });
});
