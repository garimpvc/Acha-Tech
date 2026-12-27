import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../workers/mercadolivre-preview/src/index.ts';

class MemoryKV {
  values = new Map<string, string>();
  async get(key: string) { return this.values.get(key) ?? null; }
  async put(key: string, value: string) { this.values.set(key, value); }
  async delete(key: string) { this.values.delete(key); }
}

class MemoryOAuthStateStore {
  values = new Map<string, { payload: any; expiresAt: number }>();
  locks = new Map<string, { owner: string; expiresAt: number }>();
  idFromName(_name: string) { return 'singleton'; }
  get(_id: unknown) {
    return { fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      const body = JSON.parse(String(init?.body ?? '{}'));
      if (path === '/refresh/acquire') {
        const current = this.locks.get(body.name);
        if (current && current.expiresAt > body.now) return Response.json({ acquired: current.owner === body.owner });
        this.locks.set(body.name, { owner: body.owner, expiresAt: body.expiresAt });
        return Response.json({ acquired: true });
      }
      if (path === '/refresh/release') {
        const current = this.locks.get(body.name);
        const released = current?.owner === body.owner;
        if (released) this.locks.delete(body.name);
        return Response.json({ released: Boolean(released) });
      }
      if (path === '/put') {
        this.values.set(body.state, { payload: body.payload, expiresAt: body.expiresAt });
        return Response.json({ ok: true });
      }
      if (path === '/consume') {
        const entry = this.values.get(body.state);
        if (!entry || entry.expiresAt <= Date.now()) {
          this.values.delete(body.state);
          return Response.json({ status: 'missing' });
        }
        if (Number(entry.payload.ownerId) !== Number(body.ownerId)) return Response.json({ status: 'owner' });
        if (body.requirePkce && !/^[A-Za-z0-9_-]{43}$/.test(entry.payload.codeVerifier ?? '')) return Response.json({ status: 'pkce' });
        this.values.delete(body.state);
        return Response.json({ status: 'ok', payload: entry.payload });
      }
      return new Response('Not found', { status: 404 });
    }};
  }
}

const ownerId = 123456;
const env = (kv = new MemoryKV(), stateStore = new MemoryOAuthStateStore()) => ({
  TELEGRAM_BOT_TOKEN: 'test-telegram-token',
  TELEGRAM_OWNER_ID: String(ownerId),
  WEBHOOK_SECRET: 'test-webhook-secret',
  SETUP_SECRET: 'test-setup-secret',
  MERCADOLIVRE_CLIENT_ID: 'test-client-id',
  MERCADOLIVRE_CLIENT_SECRET: 'test-client-secret',
  MERCADOLIVRE_REDIRECT_URI: 'https://example.workers.dev/oauth/callback',
  MERCADOLIVRE_PKCE_ENABLED: 'true',
  ML_OAUTH_KV: kv,
  ML_OAUTH_STATE: stateStore,
});

function webhook(text: string) {
  return new Request('https://example.workers.dev/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': 'test-webhook-secret' },
    body: JSON.stringify({ message: {
      chat: { id: ownerId, type: 'private' }, from: { id: ownerId }, text,
    } }),
  });
}

describe('OAuth do Mercado Livre — Worker privado', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('gera URL de autorização com state e PKCE S256, solicitando apenas leitura e acesso offline', async () => {
    const kv = new MemoryKV();
    const stateStore = new MemoryOAuthStateStore();
    const telegramCalls: Array<{ method: string; body: any }> = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = url.split('/').pop()!;
      telegramCalls.push({ method, body: JSON.parse(String(init?.body ?? '{}')) });
      return Response.json({ ok: true });
    }));

    const response = await worker.fetch(webhook('/mlautorizar'), env(kv, stateStore) as any);
    expect(response.status).toBe(200);
    const sent = telegramCalls.find(call => call.method === 'sendMessage');
    expect(sent).toBeTruthy();

    const message = sent!.body.text as string;
    const authorizationUrl = message.match(/https:\/\/auth\.mercadolivre\.com\.br\/authorization\?[^\s]+/)?.[0]?.replace(/&amp;/g, '&');
    expect(authorizationUrl).toBeTruthy();

    const params = new URL(authorizationUrl!).searchParams;
    expect(params.get('client_id')).toBe('test-client-id');
    expect(params.get('redirect_uri')).toBe('https://example.workers.dev/oauth/callback');
    expect(params.get('scope')).toBe('read offline_access');
    expect(params.get('code_challenge_method')).toBe('S256');
    expect(params.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(params.get('state')).toBeTruthy();
    expect(stateStore.values.has(params.get('state')!)).toBe(true);
  });

  it('troca o code, salva token criptografado e rejeita reutilização do state', async () => {
    const kv = new MemoryKV();
    const stateStore = new MemoryOAuthStateStore();
    const state = 'state-test-123';
    stateStore.values.set(state, { payload: { ownerId, codeVerifier: 'A'.repeat(43) }, expiresAt: Date.now() + 600_000 });

    const calls: Array<{ url: string; body: string }> = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = String(init?.body ?? '');
      calls.push({ url, body });
      if (url === 'https://api.mercadolibre.com/oauth/token') {
        return Response.json({
          access_token: 'access-test', refresh_token: 'refresh-test',
          expires_in: 21600, user_id: ownerId, scope: 'read offline_access',
        });
      }
      if (url.includes('api.telegram.org')) return Response.json({ ok: true });
      throw new Error('URL inesperada: ' + url);
    }));

    const callback = () => worker.fetch(
      new Request('https://example.workers.dev/oauth/callback?code=code-test&state=' + state),
      env(kv, stateStore) as any,
    );
    const first = await callback();
    expect(first.status).toBe(200);
    expect(await first.text()).toContain('Autorização concluída');
    expect(calls.some(call => call.url === 'https://api.mercadolibre.com/oauth/token' &&
      call.body.includes('grant_type=authorization_code') &&
      call.body.includes('code_verifier=' + 'A'.repeat(43)))).toBe(true);

    const stored = kv.values.get('mercadolivre:oauth:token');
    expect(stored).toBeTruthy();
    expect(stored).not.toContain('access-test');
    expect(stored).not.toContain('refresh-test');
    expect(stateStore.values.has(state)).toBe(false);

    const replay = await callback();
    expect(replay.status).toBe(400);
    expect(await replay.text()).toContain('expirado ou já utilizado');
    expect(calls.filter(call => call.url === 'https://api.mercadolibre.com/oauth/token')).toHaveLength(1);
  });

  it.each([
    ['access_token vazio', { access_token: ' ', refresh_token: 'refresh', expires_in: 3600 }],
    ['access_token não textual', { access_token: 123, refresh_token: 'refresh', expires_in: 3600 }],
    ['refresh_token ausente', { access_token: 'access', expires_in: 3600 }],
    ['expires_in zero', { access_token: 'access', refresh_token: 'refresh', expires_in: 0 }],
    ['expires_in negativo', { access_token: 'access', refresh_token: 'refresh', expires_in: -60 }],
    ['expires_in fracionário', { access_token: 'access', refresh_token: 'refresh', expires_in: 1.5 }],
    ['user_id inválido', { access_token: 'access', refresh_token: 'refresh', expires_in: 3600, user_id: '123' }],
  ])('não armazena resposta OAuth malformada: %s', async (_label, payload) => {
    const kv = new MemoryKV();
    const stateStore = new MemoryOAuthStateStore();
    const state = 'state-invalid-payload';
    stateStore.values.set(state, { payload: { ownerId, codeVerifier: 'D'.repeat(43) }, expiresAt: Date.now() + 600_000 });
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === 'https://api.mercadolibre.com/oauth/token') return Response.json(payload);
      if (url.includes('api.telegram.org')) return Response.json({ ok: true });
      throw new Error('URL inesperada: ' + url);
    }));
    const response = await worker.fetch(
      new Request('https://example.workers.dev/oauth/callback?code=code-test&state=' + state),
      env(kv, stateStore) as any,
    );
    expect(response.status).toBe(502);
    expect(await response.text()).toContain('campos ausentes ou inválidos');
    expect(kv.values.has('mercadolivre:oauth:token')).toBe(false);
  });

  it('trata JSON inválido, falha de rede, HTTP 429 e 5xx sem salvar tokens', async () => {
    const scenarios = [
      { name: 'JSON inválido', fetch: async () => new Response('not-json', { status: 200 }), status: 502 },
      { name: 'rede indisponível', fetch: async () => { throw new Error('network down'); }, status: 502 },
      { name: 'limite 429', fetch: async () => Response.json({ error: 'too_many_requests' }, { status: 429 }), status: 503 },
      { name: 'servidor 500', fetch: async () => Response.json({ error: 'server_error' }, { status: 500 }), status: 503 },
    ];
    for (const scenario of scenarios) {
      const kv = new MemoryKV();
      const stateStore = new MemoryOAuthStateStore();
      const state = 'state-' + scenario.name.replace(/\W/g, '');
      stateStore.values.set(state, { payload: { ownerId, codeVerifier: 'E'.repeat(43) }, expiresAt: Date.now() + 600_000 });
      vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === 'https://api.mercadolibre.com/oauth/token') return scenario.fetch();
        if (url.includes('api.telegram.org')) return Response.json({ ok: true });
        throw new Error('URL inesperada: ' + url);
      }));
      const response = await worker.fetch(
        new Request('https://example.workers.dev/oauth/callback?code=code-test&state=' + state),
        env(kv, stateStore) as any,
      );
      expect(response.status, scenario.name).toBe(scenario.status);
      expect(kv.values.has('mercadolivre:oauth:token'), scenario.name).toBe(false);
    }
  });

  it('orienta nova autorização quando o Refresh Token é revogado e preserva o registro anterior', async () => {
    const kv = new MemoryKV();
    const stateStore = new MemoryOAuthStateStore();
    const state = 'state-invalid-grant-refresh';
    stateStore.values.set(state, { payload: { ownerId, codeVerifier: 'F'.repeat(43) }, expiresAt: Date.now() + 600_000 });
    const sent: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://api.mercadolibre.com/oauth/token') {
        const body = String(init?.body ?? '');
        if (body.includes('grant_type=authorization_code')) {
          return Response.json({ access_token: 'access-old', refresh_token: 'refresh-old', expires_in: 1, user_id: ownerId });
        }
        return Response.json({ error: 'invalid_grant' }, { status: 400 });
      }
      if (url.includes('api.telegram.org')) {
        const body = JSON.parse(String(init?.body ?? '{}'));
        sent.push(body.text);
        return Response.json({ ok: true });
      }
      throw new Error('URL inesperada: ' + url);
    }));
    const callback = await worker.fetch(
      new Request('https://example.workers.dev/oauth/callback?code=seed-code&state=' + state),
      env(kv, stateStore) as any,
    );
    expect(callback.status).toBe(200);
    const storedBefore = kv.values.get('mercadolivre:oauth:token');
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 2_000);
    const response = await worker.fetch(
      webhook('https://www.mercadolivre.com.br/produto/p/MLB12345678?matt_tool=123'),
      env(kv, stateStore) as any,
    );
    expect(response.status).toBe(200);
    expect(sent.join('\n')).toContain('precisa ser autorizada novamente com /mlautorizar');
    expect(kv.values.get('mercadolivre:oauth:token')).toBe(storedBefore);
  });

  it('preserva o token anterior e não repete a renovação em timeout, HTTP 429 ou 5xx', async () => {
    const material = await crypto.subtle.importKey(
      'raw', new TextEncoder().encode('test-client-secret'), 'HKDF', false, ['deriveKey'],
    );
    const key = await crypto.subtle.deriveKey({
      name: 'HKDF', hash: 'SHA-256',
      salt: new TextEncoder().encode('garimpei-ml-oauth-storage-v1'),
      info: new TextEncoder().encode('aes-gcm-token-encryption'),
    }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
    const scenarios = [
      { name: 'HTTP 429', fail: async () => Response.json({ error: 'too_many_requests' }, { status: 429 }) },
      { name: 'HTTP 500', fail: async () => Response.json({ error: 'server_error' }, { status: 500 }) },
      { name: 'timeout', fail: async () => {
        const error = new Error('operation timed out');
        error.name = 'TimeoutError';
        throw error;
      } },
    ];
    for (const scenario of scenarios) {
      const kv = new MemoryKV();
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const encrypted = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv }, key,
        new TextEncoder().encode(JSON.stringify({
          access_token: 'access-expired', refresh_token: 'refresh-previous',
          expires_at: Date.now() - 1_000, user_id: ownerId,
        })),
      );
      const encryptedBytes = new Uint8Array(encrypted);
      let binary = '';
      for (const byte of encryptedBytes) binary += String.fromCharCode(byte);
      kv.values.set('mercadolivre:oauth:token', JSON.stringify({
        version: 1, iv: btoa(String.fromCharCode(...iv)), data: btoa(binary),
      }));
      const storedBefore = kv.values.get('mercadolivre:oauth:token');
      const sent: string[] = [];
      let refreshCalls = 0;
      vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === 'https://api.mercadolibre.com/oauth/token') {
          refreshCalls += 1;
          return scenario.fail();
        }
        if (url.includes('api.telegram.org')) {
          sent.push(String(JSON.parse(String(init?.body ?? '{}')).text));
          return Response.json({ ok: true });
        }
        throw new Error('A API de produtos não deveria ser chamada após falha de renovação.');
      }));
      const response = await worker.fetch(
        webhook('https://www.mercadolivre.com.br/produto/p/MLB12345678?matt_tool=123'),
        env(kv) as any,
      );
      expect(response.status, scenario.name).toBe(200);
      expect(refreshCalls, scenario.name).toBe(1);
      expect(kv.values.get('mercadolivre:oauth:token'), scenario.name).toBe(storedBefore);
      expect(sent.join('\n'), scenario.name).toContain(
        scenario.name === 'timeout' ? 'Tempo limite' : `HTTP ${scenario.name === 'HTTP 429' ? '429' : '500'}`,
      );
    }
  });

  it('não utiliza token salvo quando o envelope KV está corrompido ou o Client Secret mudou', async () => {
    const makeEnvelope = async (secret: string) => {
      const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), 'HKDF', false, ['deriveKey']);
      const key = await crypto.subtle.deriveKey({
        name: 'HKDF', hash: 'SHA-256',
        salt: new TextEncoder().encode('garimpei-ml-oauth-storage-v1'),
        info: new TextEncoder().encode('aes-gcm-token-encryption'),
      }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const encrypted = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv }, key,
        new TextEncoder().encode(JSON.stringify({
          access_token: 'secret-access', refresh_token: 'secret-refresh', expires_at: Date.now() + 60_000,
        })),
      );
      const bytes = new Uint8Array(encrypted);
      let binary = '';
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return JSON.stringify({ version: 1, iv: btoa(String.fromCharCode(...iv)), data: btoa(binary) });
    };
    const cases = [
      'not-json',
      JSON.stringify({ version: 2, iv: 'AAAAAAAAAAAAAAAA', data: 'AAAAAAAAAAAAAAAAAAAAAA==' }),
      await makeEnvelope('old-client-secret'),
    ];
    for (const stored of cases) {
      const kv = new MemoryKV();
      kv.values.set('mercadolivre:oauth:token', stored);
      const sent: string[] = [];
      vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).includes('api.telegram.org')) {
          sent.push(String(JSON.parse(String(init?.body ?? '{}')).text));
          return Response.json({ ok: true });
        }
        throw new Error('A API do Mercado Livre não deveria ser chamada.');
      }));
      const response = await worker.fetch(webhook('/mlstatus'), env(kv) as any);
      expect(response.status).toBe(200);
      expect(sent.join('\n')).toContain('Não consegui ler o token OAuth salvo');
      expect(sent.join('\n')).not.toContain('secret-access');
    }
  });

  it('consome o state atomicamente quando dois callbacks chegam ao mesmo tempo', async () => {
    const kv = new MemoryKV();
    const stateStore = new MemoryOAuthStateStore();
    const state = 'state-concurrent-123';
    stateStore.values.set(state, { payload: { ownerId, codeVerifier: 'B'.repeat(43) }, expiresAt: Date.now() + 600_000 });
    let tokenExchanges = 0;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === 'https://api.mercadolibre.com/oauth/token') {
        tokenExchanges += 1;
        return Response.json({ access_token: 'access-concurrent', refresh_token: 'refresh-concurrent', expires_in: 21600, user_id: ownerId, scope: 'read offline_access' });
      }
      if (url.includes('api.telegram.org')) return Response.json({ ok: true });
      throw new Error('URL inesperada: ' + url);
    }));
    const callback = () => worker.fetch(
      new Request('https://example.workers.dev/oauth/callback?code=code-test&state=' + state),
      env(kv, stateStore) as any,
    );
    const responses = await Promise.all([callback(), callback()]);
    expect(responses.map(response => response.status).sort()).toEqual([200, 400]);
    expect(tokenExchanges).toBe(1);
    expect(stateStore.values.has(state)).toBe(false);
  });

  it('coordena renovações simultâneas e reutiliza o token salvo pela primeira requisição', async () => {
    const kv = new MemoryKV();
    const stateStore = new MemoryOAuthStateStore();
    const state = 'state-seed-refresh';
    stateStore.values.set(state, { payload: { ownerId, codeVerifier: 'C'.repeat(43) }, expiresAt: Date.now() + 600_000 });
    let refreshCalls = 0;
    let productCalls = 0;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://api.mercadolibre.com/oauth/token') {
        const body = String(init?.body ?? '');
        if (body.includes('grant_type=authorization_code')) {
          return Response.json({ access_token: 'access-initial', refresh_token: 'refresh-initial', expires_in: 1, user_id: ownerId });
        }
        refreshCalls += 1;
        await new Promise(resolve => setTimeout(resolve, 30));
        return Response.json({ access_token: 'access-renewed', refresh_token: 'refresh-rotated', expires_in: 21600, user_id: ownerId });
      }
      if (url.includes('api.telegram.org')) return Response.json({ ok: true });
      if (url.startsWith('https://api.mercadolibre.com/items/')) {
        productCalls += 1;
        return Response.json({ message: 'produto indisponível' }, { status: 404 });
      }
      throw new Error('URL inesperada: ' + url);
    }));

    const callback = await worker.fetch(
      new Request('https://example.workers.dev/oauth/callback?code=seed-code&state=' + state),
      env(kv, stateStore) as any,
    );
    expect(callback.status).toBe(200);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 2_000);

    const affiliateUrl = 'https://www.mercadolivre.com.br/produto/p/MLB12345678?matt_tool=123';
    const [first, second] = await Promise.all([
      worker.fetch(webhook(affiliateUrl), env(kv, stateStore) as any),
      worker.fetch(webhook(affiliateUrl), env(kv, stateStore) as any),
    ]);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(refreshCalls).toBe(1);
    expect(productCalls).toBe(2);
    expect(stateStore.locks.size).toBe(0);
  });

  it('exige code_verifier quando PKCE está habilitado', async () => {
    const kv = new MemoryKV();
    const stateStore = new MemoryOAuthStateStore();
    const state = 'state-without-verifier';
    stateStore.values.set(state, { payload: { ownerId }, expiresAt: Date.now() + 600_000 });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const response = await worker.fetch(
      new Request('https://example.workers.dev/oauth/callback?code=code-test&state=' + state),
      env(kv, stateStore) as any,
    );

    expect(response.status).toBe(400);
    expect(await response.text()).toContain('Verificador PKCE ausente ou inválido');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(stateStore.values.has(state)).toBe(true);
  });

  it('recusa state associado a um proprietário diferente', async () => {
    const kv = new MemoryKV();
    const stateStore = new MemoryOAuthStateStore();
    const state = 'state-wrong-owner';
    stateStore.values.set(state, { payload: { ownerId: ownerId + 1, codeVerifier: 'A'.repeat(43) }, expiresAt: Date.now() + 600_000 });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const response = await worker.fetch(
      new Request('https://example.workers.dev/oauth/callback?code=code-test&state=' + state),
      env(kv, stateStore) as any,
    );

    expect(response.status).toBe(400);
    expect(await response.text()).toContain('não corresponde ao proprietário');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(stateStore.values.has(state)).toBe(true);
  });

  it('recusa callback sem code ou state e não chama a API externa', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const response = await worker.fetch(
      new Request('https://example.workers.dev/oauth/callback?code=only-code'),
      env() as any,
    );
    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('expõe diagnóstico do webhook somente com SETUP_SECRET e sem query da URL', async () => {
    const fetchMock = vi.fn(async () => Response.json({
      ok: true,
      result: {
        url: 'https://example.workers.dev/webhook?secret=nao-expor',
        pending_update_count: 2,
        last_error_date: 123,
        last_error_message: 'Wrong response from the webhook: 502',
        max_connections: 40,
        allowed_updates: ['message'],
      },
    }));
    vi.stubGlobal('fetch', fetchMock);

    const unauthorized = await worker.fetch(
      new Request('https://example.workers.dev/diagnostics/webhook'),
      env() as any,
    );
    expect(unauthorized.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();

    const response = await worker.fetch(new Request('https://example.workers.dev/diagnostics/webhook', {
      headers: { authorization: 'Bearer test-setup-secret' },
    }), env() as any);
    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.telegram.org/bottest-telegram-token/getWebhookInfo',
      expect.objectContaining({ method: 'GET' }),
    );
    const body = await response.json() as Record<string, unknown>;
    expect(body.webhook).toBe('https://example.workers.dev/webhook');
    expect(body.pending_update_count).toBe(2);
    expect(body.last_error_message).toBe('Wrong response from the webhook: 502');
    expect(JSON.stringify(body)).not.toContain('nao-expor');
  });

  it('retorna 500 quando o processamento do webhook falha para permitir nova tentativa', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('Telegram temporariamente indisponível');
    }));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const response = await worker.fetch(webhook('/mlstatus'), env() as any);
    expect(response.status).toBe(500);
    expect(await response.text()).toBe('Webhook processing failed');
    expect(errorSpy).toHaveBeenCalledWith(
      '[webhook] update processing failed',
      'Telegram temporariamente indisponível',
    );
  });

  it('rejeita WEBHOOK_SECRET fora do formato aceito pelo Telegram', async () => {
    const invalidEnv = { ...env(), WEBHOOK_SECRET: 'segredo com espaços' };
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const response = await worker.fetch(new Request('https://example.workers.dev/setup', {
      method: 'POST',
      headers: { authorization: 'Bearer test-setup-secret' },
    }), invalidEnv as any);
    expect(response.status).toBe(503);
    expect(await response.text()).toContain('WEBHOOK_SECRET inválido');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('bloqueia webhook sem o segredo configurado', async () => {
    const response = await worker.fetch(new Request('https://example.workers.dev/webhook', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: { chat: { id: ownerId, type: 'private' }, from: { id: ownerId }, text: '/mlstatus' } }),
    }), env() as any);
    expect(response.status).toBe(401);
  });
});
