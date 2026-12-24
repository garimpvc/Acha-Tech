import { prepareMercadoLivreLinkPreview } from '../../../src/mercadolivre-preview.ts';

interface Env {
  TELEGRAM_BOT_TOKEN: string;
  TELEGRAM_OWNER_ID: string;
  WEBHOOK_SECRET: string;
  SETUP_SECRET: string;
  MERCADOLIVRE_ACCESS_TOKEN?: string;
  MERCADOLIVRE_CLIENT_ID?: string;
  MERCADOLIVRE_CLIENT_SECRET?: string;
  MERCADOLIVRE_REDIRECT_URI?: string;
  MERCADOLIVRE_PKCE_ENABLED?: string;
  ML_OAUTH_KV?: KVNamespaceLike;
}

interface TelegramUpdate {
  message?: {
    chat?: { id?: number; type?: string };
    from?: { id?: number };
    text?: string;
  };
}

const escapeHtml = (value: unknown) => String(value ?? '').replace(/[&<>"]/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;',
}[char] ?? char));

const money = (value: number | null) => value === null
  ? 'não localizado'
  : value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

async function telegram(env: Env, method: string, body: Record<string, unknown>) {
  const response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const data = await response.json() as { ok?: boolean; description?: string };
  if (!response.ok || !data.ok) {
    const reason = typeof data.description === 'string' ? data.description : 'resposta inválida da API';
    throw new Error(`Telegram falhou em ${method} (HTTP ${response.status}): ${reason}`);
  }
  return data;
}

async function send(env: Env, chatId: number, text: string) {
  await telegram(env, 'sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
  });
}

interface KVNamespaceLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

function oauthKV(env: Env): KVNamespaceLike {
  if (!env.ML_OAUTH_KV) throw new Error('Falta criar e vincular o namespace KV ML_OAUTH_KV ao Worker.');
  return env.ML_OAUTH_KV;
}

interface MercadoLivreOAuthToken {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  user_id?: number;
  scope?: string;
  token_type?: string;
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

function bytesToArrayBuffer(value: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(value.byteLength);
  copy.set(value);
  return copy.buffer;
}

function base64Url(value: Uint8Array): string {
  return bytesToBase64(value).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function bytesToBase64(value: Uint8Array): string {
  let binary = '';
  for (const byte of value) binary += String.fromCharCode(byte);
  return btoa(binary);
}

async function tokenCryptoKey(env: Env): Promise<CryptoKey> {
  if (!env.MERCADOLIVRE_CLIENT_SECRET) throw new Error('Falta configurar MERCADOLIVRE_CLIENT_SECRET.');
  const material = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(env.MERCADOLIVRE_CLIENT_SECRET), 'HKDF', false, ['deriveKey'],
  );
  return crypto.subtle.deriveKey({
    name: 'HKDF',
    hash: 'SHA-256',
    salt: new TextEncoder().encode('garimpei-ml-oauth-storage-v1'),
    info: new TextEncoder().encode('aes-gcm-token-encryption'),
  }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function saveOAuthToken(env: Env, token: MercadoLivreOAuthToken): Promise<void> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await tokenCryptoKey(env);
  const plain = new TextEncoder().encode(JSON.stringify(token));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain);
  await oauthKV(env).put('mercadolivre:oauth:token', JSON.stringify({
    version: 1, iv: bytesToBase64(iv), data: bytesToBase64(new Uint8Array(encrypted)),
  }));
}

async function readOAuthToken(env: Env): Promise<MercadoLivreOAuthToken | null> {
  const stored = await oauthKV(env).get('mercadolivre:oauth:token');
  if (!stored) return null;
  try {
    const envelope = JSON.parse(stored) as { version?: number; iv?: string; data?: string };
    if (envelope.version !== 1 || !envelope.iv || !envelope.data) throw new Error('Formato inválido');
    const key = await tokenCryptoKey(env);
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: bytesToArrayBuffer(base64ToBytes(envelope.iv)) }, key,
      bytesToArrayBuffer(base64ToBytes(envelope.data)),
    );
    const token = JSON.parse(new TextDecoder().decode(plain)) as MercadoLivreOAuthToken;
    if (!token.access_token || !token.refresh_token || !Number.isFinite(token.expires_at)) throw new Error('Token incompleto');
    return token;
  } catch {
    throw new Error('Não consegui ler o token OAuth salvo. Confira o Client Secret; se ele foi alterado, será necessário autorizar novamente.');
  }
}

async function requestOAuthToken(body: Record<string, string>): Promise<{
  access_token?: string; refresh_token?: string; expires_in?: number;
  user_id?: number; scope?: string; token_type?: string; error?: string; message?: string;
}> {
  const response = await fetch('https://api.mercadolibre.com/oauth/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams(body),
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json() as {
    access_token?: string; refresh_token?: string; expires_in?: number;
    user_id?: number; scope?: string; token_type?: string; error?: string; message?: string;
  };
  if (!response.ok || !data.access_token || !data.refresh_token || !data.expires_in) {
    const detail = data.message || data.error || 'resposta incompleta da API';
    throw new Error(`Mercado Livre OAuth respondeu HTTP ${response.status}: ${detail}`);
  }
  return data;
}

function oauthConfiguration(env: Env): { clientId: string; clientSecret: string; redirectUri: string } {
  const { MERCADOLIVRE_CLIENT_ID, MERCADOLIVRE_CLIENT_SECRET, MERCADOLIVRE_REDIRECT_URI } = env;
  if (!MERCADOLIVRE_CLIENT_ID || !MERCADOLIVRE_CLIENT_SECRET || !MERCADOLIVRE_REDIRECT_URI) {
    throw new Error('Falta configurar MERCADOLIVRE_CLIENT_ID, MERCADOLIVRE_CLIENT_SECRET e MERCADOLIVRE_REDIRECT_URI no Worker.');
  }
  const redirect = new URL(MERCADOLIVRE_REDIRECT_URI);
  if (redirect.protocol !== 'https:' || redirect.pathname !== '/oauth/callback') {
    throw new Error('MERCADOLIVRE_REDIRECT_URI deve ser HTTPS e terminar exatamente em /oauth/callback.');
  }
  return { clientId: MERCADOLIVRE_CLIENT_ID, clientSecret: MERCADOLIVRE_CLIENT_SECRET, redirectUri: redirect.toString() };
}

async function getValidMercadoLivreAccessToken(env: Env): Promise<string | undefined> {
  const token = await readOAuthToken(env);
  if (!token) return env.MERCADOLIVRE_ACCESS_TOKEN;
  if (token.expires_at > Date.now() + 90_000) return token.access_token;
  const config = oauthConfiguration(env);
  const refreshed = await requestOAuthToken({
    grant_type: 'refresh_token',
    client_id: config.clientId,
    client_secret: config.clientSecret,
    refresh_token: token.refresh_token,
  });
  await saveOAuthToken(env, {
    access_token: refreshed.access_token!,
    refresh_token: refreshed.refresh_token!,
    expires_at: Date.now() + refreshed.expires_in! * 1000,
    user_id: refreshed.user_id ?? token.user_id,
    scope: refreshed.scope ?? token.scope,
    token_type: refreshed.token_type ?? token.token_type,
  });
  return refreshed.access_token;
}

async function beginMercadoLivreAuthorization(env: Env, ownerId: number): Promise<string> {
  const config = oauthConfiguration(env);
  const state = crypto.randomUUID();
  const usePkce = env.MERCADOLIVRE_PKCE_ENABLED === 'true';
  let codeVerifier: string | undefined;
  let codeChallenge: string | undefined;
  if (usePkce) {
    codeVerifier = base64Url(crypto.getRandomValues(new Uint8Array(32)));
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(codeVerifier));
    codeChallenge = base64Url(new Uint8Array(digest));
  }
  await oauthKV(env).put(`mercadolivre:oauth:state:${state}`, JSON.stringify({ ownerId, codeVerifier }), { expirationTtl: 600 });
  const params: Record<string, string> = {
    response_type: 'code',
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    state,
    // Solicita somente leitura e renovação offline; não solicita permissão de escrita.
    scope: 'read offline_access',
  };
  if (codeChallenge) {
    params.code_challenge = codeChallenge;
    params.code_challenge_method = 'S256';
  }
  const authorize = new URL('https://auth.mercadolivre.com.br/authorization');
  authorize.search = new URLSearchParams(params).toString();
  return authorize.toString();
}

async function completeMercadoLivreAuthorization(requestUrl: URL, env: Env): Promise<Response> {
  const oauthError = requestUrl.searchParams.get('error');
  if (oauthError) return new Response('A autorização do Mercado Livre foi cancelada ou recusada. Você pode voltar ao Telegram e tentar /mlautorizar novamente.', { status: 400 });
  const code = requestUrl.searchParams.get('code');
  const state = requestUrl.searchParams.get('state');
  if (!code || !state || code.length > 4096 || state.length > 256) {
    return new Response('Retorno OAuth inválido. Volte ao Telegram e inicie novamente com /mlautorizar.', { status: 400 });
  }
  const stateKey = `mercadolivre:oauth:state:${state}`;
  const stateData = await oauthKV(env).get(stateKey);
  if (!stateData) return new Response('Estado OAuth expirado ou já utilizado. Volte ao Telegram e inicie novamente com /mlautorizar.', { status: 400 });
  let statePayload: { ownerId: string | number; codeVerifier?: string };
  try {
    statePayload = JSON.parse(stateData) as { ownerId: string | number; codeVerifier?: string };
  } catch {
    return new Response('Estado OAuth inválido. Volte ao Telegram e inicie novamente com /mlautorizar.', { status: 400 });
  }
  const numericOwner = Number(statePayload.ownerId);
  const configuredOwner = Number(env.TELEGRAM_OWNER_ID);
  if (!Number.isSafeInteger(numericOwner) || numericOwner !== configuredOwner) {
    return new Response('Estado OAuth não corresponde ao proprietário configurado. Inicie novamente pelo Telegram.', { status: 400 });
  }
  const pkceEnabled = env.MERCADOLIVRE_PKCE_ENABLED === 'true';
  if (pkceEnabled && (!statePayload.codeVerifier || !/^[A-Za-z0-9_-]{43}$/.test(statePayload.codeVerifier))) {
    return new Response('Verificador PKCE ausente ou inválido. Volte ao Telegram e inicie novamente com /mlautorizar.', { status: 400 });
  }
  // Consome o state somente depois de validar proprietário e PKCE. A próxima etapa
  // substituirá este read/delete por consumo atômico via Durable Object.
  await oauthKV(env).delete(stateKey);
  const config = oauthConfiguration(env);
  const exchangeBody: Record<string, string> = {
    grant_type: 'authorization_code',
    client_id: config.clientId,
    client_secret: config.clientSecret,
    code,
    redirect_uri: config.redirectUri,
  };
  if (statePayload.codeVerifier) exchangeBody.code_verifier = statePayload.codeVerifier;
  const token = await requestOAuthToken(exchangeBody);
  await saveOAuthToken(env, {
    access_token: token.access_token!,
    refresh_token: token.refresh_token!,
    expires_at: Date.now() + token.expires_in! * 1000,
    user_id: token.user_id,
    scope: token.scope,
    token_type: token.token_type,
  });
  if (Number.isSafeInteger(numericOwner)) {
    await send(env, numericOwner, '✅ <b>Mercado Livre autorizado!</b> A conexão OAuth foi concluída e os tokens foram armazenados criptografados. A renovação será automática. Nenhuma oferta foi publicada.');
  }
  return new Response('<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Autorização concluída</title><body><h2>Autorização concluída</h2><p>Você já pode voltar ao Telegram. A conexão do Mercado Livre foi salva com segurança.</p></body></html>', {
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });
}

function parseInput(raw: string): { affiliateUrl: string; fallbackProductUrl?: string } {
  const text = raw.trim().replace(/^\/mlprevia(?:@\w+)?\s*/i, '').trim();
  const parts = text.split('|').map((part) => part.trim());
  const affiliateUrl = parts[0] ?? '';
  const fallbackProductUrl = parts[1] || undefined;
  if (parts.length > 2 || !/^https:\/\/meli\.la\//i.test(affiliateUrl) ||
      /\s/.test(affiliateUrl) || (fallbackProductUrl &&
      (!/^https:\/\/([a-z0-9-]+\.)*mercadolivre\.com\.br\//i.test(fallbackProductUrl) || /\s/.test(fallbackProductUrl)))) {
    throw new Error('Envie o link curto do Mercado Livre. Se ele não identificar o anúncio ou retornar HTTP 403, acrescente | e o link público do anúncio.');
  }
  return { affiliateUrl, fallbackProductUrl };
}

async function handleMessage(env: Env, update: TelegramUpdate) {
  const message = update.message;
  if (!message?.text || message.chat?.type !== 'private' || !message.chat.id) return;
  const ownerId = Number(env.TELEGRAM_OWNER_ID);
  if (!Number.isSafeInteger(ownerId) || message.from?.id !== ownerId || message.chat.id !== ownerId) return;

  const text = message.text.trim();
  const command = text.split(/\s+/)[0].toLowerCase().replace(/@\w+$/, '');
  if (command === '/mlautorizar') {
    try {
      const authorizationUrl = await beginMercadoLivreAuthorization(env, ownerId);
      await send(env, ownerId, '🔐 <b>Autorizar Mercado Livre</b>\n\nAbra este link e entre na conta que deseja conectar. O link expira em 10 minutos e só pode ser usado uma vez:\n' + escapeHtml(authorizationUrl) + '\n\nDepois da autorização, você receberá a confirmação aqui. Nenhuma oferta será publicada.');
    } catch (error) {
      await send(env, ownerId, '⚠️ ' + escapeHtml(error instanceof Error ? error.message : 'Não consegui iniciar a autorização.'));
    }
    return;
  }
  if (command === '/mlstatus') {
    try {
      const token = await readOAuthToken(env);
      await send(env, ownerId, token
        ? '✅ Mercado Livre conectado. Token armazenado criptografado; validade atual até ' + new Date(token.expires_at).toLocaleString('pt-BR') + '. Escopos retornados: ' + (token.scope || 'não informados pela API') + '. A renovação é automática quando necessário.'
        : 'ℹ️ Mercado Livre ainda não está conectado. Envie /mlautorizar para iniciar.');
    } catch (error) {
      await send(env, ownerId, '⚠️ ' + escapeHtml(error instanceof Error ? error.message : 'Não consegui consultar a conexão.'));
    }
    return;
  }

  if (command === '/start' || command === '/ajuda' || command === '/help') {
    await send(env, ownerId, [
      '👋 <b>Bot de prévias do Garimpei pra Você</b>',
      '',
      'Agora você pode enviar somente o link curto de afiliada do Mercado Livre — sem comando.',
      'Se o link curto não identificar o anúncio ou retornar HTTP 403, envie o link curto, uma barra vertical (|) e o link público do anúncio.',
      '',
      '🔒 Este bot apenas consulta e mostra prévias. Não aprova nem publica ofertas.',
      '🔐 /mlautorizar — conectar sua conta Mercado Livre; /mlstatus — verificar a conexão.',
    ].join('\n'));
    return;
  }

  const raw = text;
  if (command !== '/mlprevia' && !/^https:\/\/meli\.la\//i.test(text)) {
    await send(env, ownerId, 'Envie somente um link https://meli.la/ do Mercado Livre. Não precisa escrever /mlprevia.');
    return;
  }

  let input: { affiliateUrl: string; fallbackProductUrl?: string };
  try {
    input = parseInput(raw);
  } catch (error) {
    await send(env, ownerId, '⚠️ ' + escapeHtml(error instanceof Error ? error.message : 'Link inválido.'));
    return;
  }

  await send(env, ownerId, '🔎 Consultando o anúncio público do Mercado Livre…');
  try {
    const accessToken = await getValidMercadoLivreAccessToken(env);
    const preview = await prepareMercadoLivreLinkPreview(input.affiliateUrl, fetch, input.fallbackProductUrl, accessToken);
    if (!preview.image) {
      await send(env, ownerId, [
        '⚠️ <b>Não consegui montar uma oferta pronta para postar.</b>',
        '',
        'O anúncio foi identificado, mas não consegui obter uma imagem válida do produto. Para evitar uma publicação incompleta, não enviei a oferta.',
        '',
        '🔒 Nenhuma publicação foi realizada.',
      ].join('\n'));
      const missing = [
        preview.price === null ? '• Preço atual não identificado na página consultada.' : '',
        preview.originalPrice === null ? '• Preço anterior não identificado na página consultada.' : '',
        preview.rating == null ? '• Avaliação não identificada.' : '',
        preview.sales == null ? '• Quantidade de vendas não identificada.' : '',
        '• Imagem do produto indisponível para envio.',
      ].filter(Boolean);
      const diagnostics = preview.diagnostics?.length
        ? '\n\n<b>Diagnóstico técnico:</b>\n' + preview.diagnostics.map(escapeHtml).join('\n')
        : '';
      await send(env, ownerId, '<b>ℹ️ Dados não localizados</b>\n' + missing.join('\n') + diagnostics);
      return;
    }

    // Envia a foto real do anúncio com a legenda pronta e botão para o link de afiliada.
    await telegram(env, 'sendPhoto', {
      chat_id: ownerId,
      photo: preview.image,
      caption: preview.caption,
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [[{ text: '🛒 PEGUE O SEU AQUI', url: preview.affiliateUrl }]],
      },
    });

    const missing = [
      preview.price === null ? '• Preço atual não identificado na página consultada.' : '',
      preview.originalPrice === null ? '• Preço anterior não identificado na página consultada.' : '',
      preview.rating == null ? '• Avaliação não identificada.' : '',
      preview.sales == null ? '• Quantidade de vendas não identificada.' : '',
    ].filter(Boolean);
    const status = [
      '<b>🧪 PRÉVIA DO MERCADO LIVRE — NADA SERÁ PUBLICADO</b>',
      '',
      '<b>Produto:</b> ' + escapeHtml(preview.name),
      '<b>Canal sugerido:</b> ' + (preview.niche === 'infantil' ? 'Infantil' : 'Geral'),
      '<b>Link de afiliada:</b> ' + escapeHtml(preview.affiliateUrl),
      '',
      missing.length
        ? '<b>ℹ️ Dados não localizados (não incluídos na oferta):</b>\n' + missing.join('\n')
        : '✅ Todos os dados principais foram identificados.',
      '',
      '🔒 Esta é apenas uma prévia enviada no privado. Aprovação e publicação continuam desabilitadas.',
      ...(preview.diagnostics?.length ? ['', '<b>Diagnóstico técnico:</b>', ...preview.diagnostics.map(escapeHtml)] : []),
    ].join('\n');
    await send(env, ownerId, status);
  } catch (error) {
    await send(env, ownerId, '⚠️ Não consegui gerar a prévia: ' + escapeHtml(error instanceof Error ? error.message : 'erro desconhecido'));
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/health' && request.method === 'GET') {
      return new Response('Cloudflare preview worker online', { status: 200 });
    }

    if (url.pathname === '/diagnostics/webhook' && request.method === 'GET') {
      if (!env.SETUP_SECRET || request.headers.get('authorization') !== `Bearer ${env.SETUP_SECRET}`) {
        return new Response('Unauthorized', { status: 401 });
      }
      if (!env.TELEGRAM_BOT_TOKEN) {
        return Response.json({ ok: false, error: 'Missing Telegram bot token' }, { status: 503 });
      }
      try {
        const response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/getWebhookInfo`, {
          method: 'GET',
          signal: AbortSignal.timeout(10_000),
        });
        const data = await response.json() as {
          ok?: boolean;
          description?: string;
          result?: {
            url?: string;
            has_custom_certificate?: boolean;
            pending_update_count?: number;
            last_error_date?: number;
            last_error_message?: string;
            max_connections?: number;
            allowed_updates?: string[];
          };
        };
        if (!response.ok || !data.ok || !data.result) {
          return Response.json({ ok: false, error: data.description || 'Telegram getWebhookInfo failed' }, { status: 502 });
        }
        const info = data.result;
        let webhook = '';
        if (info.url) {
          try {
            const parsed = new URL(info.url);
            webhook = parsed.origin + parsed.pathname;
          } catch {
            webhook = 'URL configurada, mas inválida';
          }
        }
        return Response.json({
          ok: true,
          webhook,
          pending_update_count: info.pending_update_count ?? 0,
          last_error_date: info.last_error_date ?? null,
          last_error_message: info.last_error_message ?? null,
          max_connections: info.max_connections ?? null,
          allowed_updates: info.allowed_updates ?? [],
        });
      } catch (error) {
        console.error('[webhook-diagnostics] Telegram API request failed', error instanceof Error ? error.message : 'unknown error');
        return Response.json({ ok: false, error: 'Não foi possível consultar o estado do webhook no Telegram.' }, { status: 502 });
      }
    }

    if (url.pathname === '/setup' && request.method === 'POST') {
      if (!env.SETUP_SECRET || request.headers.get('authorization') !== `Bearer ${env.SETUP_SECRET}`) {
        return new Response('Unauthorized', { status: 401 });
      }
      if (!env.TELEGRAM_BOT_TOKEN || !env.WEBHOOK_SECRET) {
        return new Response('Missing Telegram configuration', { status: 503 });
      }
      if (!/^[A-Za-z0-9_-]{1,256}$/.test(env.WEBHOOK_SECRET)) {
        return Response.json({
          ok: false,
          error: 'WEBHOOK_SECRET inválido: use de 1 a 256 caracteres, somente letras, números, "_" ou "-".',
        }, { status: 503 });
      }
      const webhookUrl = `${url.origin}/webhook`;
      try {
        await telegram(env, 'setWebhook', {
          url: webhookUrl,
          secret_token: env.WEBHOOK_SECRET,
          allowed_updates: ['message'],
          drop_pending_updates: false,
        });
        return Response.json({ ok: true, webhook: webhookUrl });
      } catch (error) {
        const reason = error instanceof Error ? error.message : 'erro desconhecido ao configurar o webhook';
        return Response.json({ ok: false, error: reason }, { status: 502 });
      }
    }

    if (url.pathname === '/oauth/callback' && request.method === 'GET') {
      try {
        return await completeMercadoLivreAuthorization(url, env);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Falha inesperada na autorização.';
        return new Response('Não foi possível concluir a autorização: ' + message, { status: 502, headers: { 'content-type': 'text/plain; charset=utf-8' } });
      }
    }

    if (url.pathname === '/webhook' && request.method === 'POST') {
      if (!env.WEBHOOK_SECRET ||
          request.headers.get('x-telegram-bot-api-secret-token') !== env.WEBHOOK_SECRET) {
        return new Response('Unauthorized', { status: 401 });
      }
      let update: TelegramUpdate;
      try {
        update = await request.json() as TelegramUpdate;
      } catch {
        return new Response('Bad request', { status: 400 });
      }
      try {
        await handleMessage(env, update);
        return new Response('ok');
      } catch (error) {
        console.error('[webhook] update processing failed', error instanceof Error ? error.message : 'unknown error');
        // Telegram deve tentar novamente quando o processamento falhar.
        return new Response('Webhook processing failed', { status: 500 });
      }
    }

    return new Response('Not found', { status: 404 });
  },
};
