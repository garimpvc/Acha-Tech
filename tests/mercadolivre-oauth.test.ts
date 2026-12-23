import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../workers/mercadolivre-preview/src/index.ts';

class MemoryKV {
  values = new Map<string, string>();
  async get(key: string) { return this.values.get(key) ?? null; }
  async put(key: string, value: string) { this.values.set(key, value); }
  async delete(key: string) { this.values.delete(key); }
}

const ownerId = 123456;
const env = (kv = new MemoryKV()) => ({
  TELEGRAM_BOT_TOKEN: 'test-telegram-token',
  TELEGRAM_OWNER_ID: String(ownerId),
  WEBHOOK_SECRET: 'test-webhook-secret',
  SETUP_SECRET: 'test-setup-secret',
  MERCADOLIVRE_CLIENT_ID: 'test-client-id',
  MERCADOLIVRE_CLIENT_SECRET: 'test-client-secret',
  MERCADOLIVRE_REDIRECT_URI: 'https://example.workers.dev/oauth/callback',
  MERCADOLIVRE_PKCE_ENABLED: 'true',
  ML_OAUTH_KV: kv,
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
  afterEach(() => vi.unstubAllGlobals());

  it('gera URL de autorização com state e PKCE S256, solicitando apenas leitura e acesso offline', async () => {
    const kv = new MemoryKV();
    const telegramCalls: Array<{ method: string; body: any }> = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = url.split('/').pop()!;
      telegramCalls.push({ method, body: JSON.parse(String(init?.body ?? '{}')) });
      return Response.json({ ok: true });
    }));

    const response = await worker.fetch(webhook('/mlautorizar'), env(kv) as any);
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
    expect(kv.values.has('mercadolivre:oauth:state:' + params.get('state'))).toBe(true);
  });

  it('troca o code, salva token criptografado e rejeita reutilização do state', async () => {
    const kv = new MemoryKV();
    const state = 'state-test-123';
    await kv.put('mercadolivre:oauth:state:' + state, JSON.stringify({
      ownerId, codeVerifier: 'A'.repeat(43),
    }));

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
      env(kv) as any,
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
    expect(kv.values.has('mercadolivre:oauth:state:' + state)).toBe(false);

    const replay = await callback();
    expect(replay.status).toBe(400);
    expect(await replay.text()).toContain('expirado ou já utilizado');
    expect(calls.filter(call => call.url === 'https://api.mercadolibre.com/oauth/token')).toHaveLength(1);
  });

  it('exige code_verifier quando PKCE está habilitado', async () => {
    const kv = new MemoryKV();
    const state = 'state-without-verifier';
    await kv.put('mercadolivre:oauth:state:' + state, JSON.stringify({ ownerId }));
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const response = await worker.fetch(
      new Request('https://example.workers.dev/oauth/callback?code=code-test&state=' + state),
      env(kv) as any,
    );

    expect(response.status).toBe(400);
    expect(await response.text()).toContain('Verificador PKCE ausente ou inválido');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(kv.values.has('mercadolivre:oauth:state:' + state)).toBe(true);
  });

  it('recusa state associado a um proprietário diferente', async () => {
    const kv = new MemoryKV();
    const state = 'state-wrong-owner';
    await kv.put('mercadolivre:oauth:state:' + state, JSON.stringify({
      ownerId: ownerId + 1, codeVerifier: 'A'.repeat(43),
    }));
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const response = await worker.fetch(
      new Request('https://example.workers.dev/oauth/callback?code=code-test&state=' + state),
      env(kv) as any,
    );

    expect(response.status).toBe(400);
    expect(await response.text()).toContain('não corresponde ao proprietário');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(kv.values.has('mercadolivre:oauth:state:' + state)).toBe(true);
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

  it('bloqueia webhook sem o segredo configurado', async () => {
    const response = await worker.fetch(new Request('https://example.workers.dev/webhook', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: { chat: { id: ownerId, type: 'private' }, from: { id: ownerId }, text: '/mlstatus' } }),
    }), env() as any);
    expect(response.status).toBe(401);
  });
});
