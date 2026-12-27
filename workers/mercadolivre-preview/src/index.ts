import { prepareMercadoLivreLinkPreview } from '../../../src/mercadolivre-preview.ts';
import { parseMercadoLivreProductHtml } from '../../../src/mercadolivre-product.ts';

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
  ML_OAUTH_STATE: OAuthStateNamespace;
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

interface OAuthStateStub { fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>; }
interface OAuthStateNamespace { idFromName(name: string): unknown; get(id: unknown): OAuthStateStub; }
interface OAuthStateSql { exec(query: string, ...bindings: unknown[]): { toArray(): Array<Record<string, unknown>>; rowsWritten?: number }; }
interface OAuthStateStorage { sql: OAuthStateSql; transactionSync<T>(callback: () => T): T; }
interface OAuthStateContext { storage: OAuthStateStorage; }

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
    if (envelope.version !== 1 || typeof envelope.iv !== 'string' || typeof envelope.data !== 'string') {
      throw new Error('Formato inválido');
    }
    const iv = base64ToBytes(envelope.iv);
    const ciphertext = base64ToBytes(envelope.data);
    if (iv.byteLength !== 12 || ciphertext.byteLength < 16) throw new Error('Envelope criptográfico inválido');
    const key = await tokenCryptoKey(env);
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: bytesToArrayBuffer(iv) }, key, bytesToArrayBuffer(ciphertext),
    );
    const decoded: unknown = JSON.parse(new TextDecoder().decode(plain));
    if (!isRecord(decoded) ||
        typeof decoded.access_token !== 'string' || !decoded.access_token.trim() ||
        typeof decoded.refresh_token !== 'string' || !decoded.refresh_token.trim() ||
        typeof decoded.expires_at !== 'number' || !Number.isSafeInteger(decoded.expires_at) || decoded.expires_at <= 0 ||
        (decoded.user_id !== undefined && (typeof decoded.user_id !== 'number' || !Number.isSafeInteger(decoded.user_id) || decoded.user_id <= 0)) ||
        (decoded.scope !== undefined && typeof decoded.scope !== 'string') ||
        (decoded.token_type !== undefined && typeof decoded.token_type !== 'string')) {
      throw new Error('Token armazenado incompleto ou inválido');
    }
    return decoded as unknown as MercadoLivreOAuthToken;
  } catch {
    throw new Error('Não consegui ler o token OAuth salvo. Confira o Client Secret; se ele foi alterado, será necessário autorizar novamente.');
  }
}

interface MercadoLivreOAuthTokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  user_id?: number;
  scope?: string;
  token_type?: string;
}

class MercadoLivreOAuthError extends Error {
  constructor(message: string, readonly status?: number, readonly code?: string) {
    super(message);
    this.name = 'MercadoLivreOAuthError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function requestOAuthToken(body: Record<string, string>): Promise<MercadoLivreOAuthTokenResponse> {
  let response: Response;
  try {
    response = await fetch('https://api.mercadolibre.com/oauth/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams(body),
      signal: AbortSignal.timeout(15000),
    });
  } catch (error) {
    const timedOut = error instanceof Error && /timeout|abort/i.test(error.name + ' ' + error.message);
    throw new MercadoLivreOAuthError(
      timedOut ? 'Tempo limite ao comunicar com o OAuth do Mercado Livre. Tente novamente.' :
        'Falha de comunicação com o OAuth do Mercado Livre. Tente novamente.',
      undefined, timedOut ? 'timeout' : 'network_error',
    );
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new MercadoLivreOAuthError(
      `O OAuth do Mercado Livre retornou uma resposta que não é JSON válido (HTTP ${response.status}).`,
      response.status, 'invalid_json',
    );
  }
  const payload = isRecord(data) ? data : {};
  const apiCode = typeof payload.error === 'string' ? payload.error : undefined;

  if (!response.ok) {
    if (apiCode === 'invalid_grant') {
      throw new MercadoLivreOAuthError(
        body.grant_type === 'refresh_token'
          ? 'O Refresh Token foi recusado pelo Mercado Livre. A conta precisa ser autorizada novamente com /mlautorizar.'
          : 'O código de autorização expirou ou foi recusado. Inicie uma nova autorização com /mlautorizar.',
        response.status, apiCode,
      );
    }
    throw new MercadoLivreOAuthError(
      `O OAuth do Mercado Livre respondeu HTTP ${response.status}. ${response.status === 429
        ? 'Aguarde antes de tentar novamente.' : response.status >= 500
          ? 'O serviço está temporariamente indisponível.' : 'Confira a autorização e tente novamente.'}`,
      response.status, apiCode ?? 'http_error',
    );
  }

  const accessToken = payload.access_token;
  const refreshToken = payload.refresh_token;
  const expiresIn = payload.expires_in;
  const userId = payload.user_id;
  const scope = payload.scope;
  const tokenType = payload.token_type;
  const validOptionalString = (value: unknown) => value === undefined ||
    (typeof value === 'string' && value.trim().length > 0);
  if (typeof accessToken !== 'string' || !accessToken.trim() || accessToken.length > 16_384 ||
      typeof refreshToken !== 'string' || !refreshToken.trim() || refreshToken.length > 16_384 ||
      typeof expiresIn !== 'number' || !Number.isSafeInteger(expiresIn) || expiresIn <= 0 ||
      (userId !== undefined && (typeof userId !== 'number' || !Number.isSafeInteger(userId) || userId <= 0)) ||
      !validOptionalString(scope) || !validOptionalString(tokenType)) {
    throw new MercadoLivreOAuthError(
      'O OAuth do Mercado Livre retornou campos ausentes ou inválidos. Nenhum token foi armazenado.',
      response.status, 'invalid_response',
    );
  }
  if (!Number.isSafeInteger(Date.now() + expiresIn * 1000)) {
    throw new MercadoLivreOAuthError(
      'O OAuth do Mercado Livre retornou um prazo de validade inválido. Nenhum token foi armazenado.',
      response.status, 'invalid_expiry',
    );
  }
  return {
    access_token: accessToken,
    refresh_token: refreshToken,
    expires_in: expiresIn,
    ...(typeof userId === 'number' ? { user_id: userId } : {}),
    ...(typeof scope === 'string' ? { scope } : {}),
    ...(typeof tokenType === 'string' ? { token_type: tokenType } : {}),
  };
}

function oauthConfiguration(env: Env): { clientId: string; clientSecret: string; redirectUri: string } {
  const { MERCADOLIVRE_CLIENT_ID, MERCADOLIVRE_CLIENT_SECRET, MERCADOLIVRE_REDIRECT_URI } = env;
  const missing = [
    !MERCADOLIVRE_CLIENT_ID ? 'MERCADOLIVRE_CLIENT_ID' : '',
    !MERCADOLIVRE_CLIENT_SECRET ? 'MERCADOLIVRE_CLIENT_SECRET' : '',
    !MERCADOLIVRE_REDIRECT_URI ? 'MERCADOLIVRE_REDIRECT_URI' : '',
  ].filter(Boolean);
  if (missing.length) {
    throw new Error('Variável(is) OAuth ausente(s) neste Preview: ' + missing.join(', ') + '.');
  }
  const clientId = MERCADOLIVRE_CLIENT_ID!;
  const clientSecret = MERCADOLIVRE_CLIENT_SECRET!;
  const configuredRedirectUri = MERCADOLIVRE_REDIRECT_URI!;
  const redirect = new URL(configuredRedirectUri);
  if (redirect.protocol !== 'https:' || redirect.pathname !== '/oauth/callback') {
    throw new Error('MERCADOLIVRE_REDIRECT_URI deve ser HTTPS e terminar exatamente em /oauth/callback.');
  }
  return { clientId, clientSecret, redirectUri: redirect.toString() };
}

const OAUTH_REFRESH_LOCK_NAME = 'mercadolivre-token-refresh';
const OAUTH_REFRESH_LOCK_LEASE_MS = 60_000;
const OAUTH_REFRESH_LOCK_WAIT_MS = 25_000;
const OAUTH_REFRESH_LOCK_POLL_MS = 100;

async function oauthRefreshLockRequest(
  env: Env,
  path: '/refresh/acquire' | '/refresh/release',
  owner: string,
): Promise<boolean> {
  const result = await oauthStateRequest(env, path, {
    name: OAUTH_REFRESH_LOCK_NAME,
    owner,
    now: Date.now(),
    expiresAt: Date.now() + OAUTH_REFRESH_LOCK_LEASE_MS,
  });
  return path === '/refresh/acquire' ? result.acquired === true : result.released === true;
}

async function acquireOAuthRefreshLock(env: Env, owner: string): Promise<void> {
  const deadline = Date.now() + OAUTH_REFRESH_LOCK_WAIT_MS;
  do {
    if (await oauthRefreshLockRequest(env, '/refresh/acquire', owner)) return;
    if (Date.now() >= deadline) break;
    await new Promise(resolve => setTimeout(resolve, OAUTH_REFRESH_LOCK_POLL_MS));
  } while (Date.now() < deadline);
  throw new Error('A renovação do token do Mercado Livre já está em andamento. Tente novamente em instantes.');
}

async function getValidMercadoLivreAccessToken(env: Env): Promise<string | undefined> {
  const token = await readOAuthToken(env);
  if (!token) return env.MERCADOLIVRE_ACCESS_TOKEN;
  if (token.expires_at > Date.now() + 90_000) return token.access_token;

  // A trava vive no Durable Object SQLite: ela coordena todas as instâncias do Worker.
  const lockOwner = crypto.randomUUID();
  await acquireOAuthRefreshLock(env, lockOwner);
  try {
    // Outra requisição pode ter renovado enquanto esta aguardava a trava.
    const latestToken = await readOAuthToken(env);
    if (!latestToken) throw new Error('O token OAuth do Mercado Livre não está mais disponível.');
    if (latestToken.expires_at > Date.now() + 90_000) return latestToken.access_token;

    const config = oauthConfiguration(env);
    const refreshed = await requestOAuthToken({
      grant_type: 'refresh_token',
      client_id: config.clientId,
      client_secret: config.clientSecret,
      refresh_token: latestToken.refresh_token,
    });
    await saveOAuthToken(env, {
      access_token: refreshed.access_token,
      refresh_token: refreshed.refresh_token,
      expires_at: Date.now() + refreshed.expires_in * 1000,
      user_id: refreshed.user_id ?? latestToken.user_id,
      scope: refreshed.scope ?? latestToken.scope,
      token_type: refreshed.token_type ?? latestToken.token_type,
    });
    return refreshed.access_token;
  } finally {
    // A lease também expira automaticamente caso a instância seja encerrada abruptamente.
    try { await oauthRefreshLockRequest(env, '/refresh/release', lockOwner); }
    catch { /* Não mascara o resultado da renovação; a lease limita a duração da trava. */ }
  }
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
  await putOAuthState(env, state, { ownerId, codeVerifier });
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
  const consumed = await consumeOAuthState(env, state, Number(env.TELEGRAM_OWNER_ID), env.MERCADOLIVRE_PKCE_ENABLED === 'true');
  if (consumed.status === 'missing') return new Response('Estado OAuth expirado ou já utilizado. Volte ao Telegram e inicie novamente com /mlautorizar.', { status: 400 });
  if (consumed.status === 'owner') return new Response('Estado OAuth não corresponde ao proprietário configurado. Inicie novamente pelo Telegram.', { status: 400 });
  if (consumed.status === 'pkce') return new Response('Verificador PKCE ausente ou inválido. Volte ao Telegram e inicie novamente com /mlautorizar.', { status: 400 });
  const statePayload = consumed.payload;
  const numericOwner = Number(statePayload.ownerId);
  const config = oauthConfiguration(env);
  const exchangeBody: Record<string, string> = {
    grant_type: 'authorization_code',
    client_id: config.clientId,
    client_secret: config.clientSecret,
    code,
    redirect_uri: config.redirectUri,
  };
  if (statePayload.codeVerifier) exchangeBody.code_verifier = statePayload.codeVerifier;
  let token: MercadoLivreOAuthTokenResponse;
  try {
    token = await requestOAuthToken(exchangeBody);
  } catch (error) {
    if (error instanceof MercadoLivreOAuthError) {
      return new Response(error.message + ' O state já foi consumido por segurança; inicie uma nova autorização pelo Telegram.', {
        status: error.status === 429 || (error.status !== undefined && error.status >= 500)
          ? 503 : error.code === 'invalid_grant' || (error.status !== undefined && error.status >= 400)
            ? 400 : 502,
        headers: { 'cache-control': 'no-store', 'content-type': 'text/plain; charset=utf-8' },
      });
    }
    throw error;
  }
  await saveOAuthToken(env, {
    access_token: token.access_token,
    refresh_token: token.refresh_token,
    expires_at: Date.now() + token.expires_in * 1000,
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

function isSupportedAffiliateUrl(value: string): boolean {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    const officialHost = host === 'meli.la' || host === 'mercadolivre.com.br' ||
      host.endsWith('.mercadolivre.com.br');
    if (url.protocol !== 'https:' || !officialHost || (url.port && url.port !== '443') ||
        url.username || url.password) return false;
    if (host === 'meli.la') return true;
    return /\bMLB-?\d{6,}\b/i.test(url.pathname + url.search) &&
      (url.searchParams.has('matt_tool') || url.searchParams.has('matt_word'));
  } catch { return false; }
}

function parseInput(raw: string): { affiliateUrl: string } {
  const text = raw.trim().replace(/^\/mlprevia(?:@\w+)?\s*/i, '').trim();
  const parts = text.split('|').map((part) => part.trim());
  const affiliateUrl = parts[0] ?? '';
  if (parts.length !== 1 || !isSupportedAffiliateUrl(affiliateUrl) || /\s/.test(affiliateUrl)) {
    throw new Error('Envie somente um link de afiliada do Mercado Livre (curto meli.la ou completo com ID MLB e identificação de afiliado). O bot consulta o anúncio automaticamente; não envie um segundo link nem dados manuais.');
  }
  return { affiliateUrl };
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
      'Envie somente um link de afiliada do Mercado Livre — curto (meli.la) ou completo. Não precisa de link público separado nem de comando.',
      '',
      '🔒 Este bot apenas consulta e mostra prévias. Não aprova nem publica ofertas.',
      '🔐 /mlautorizar — conectar sua conta Mercado Livre; /mlstatus — verificar a conexão.',
    ].join('\n'));
    return;
  }

  const raw = text;
  if (command !== '/mlprevia' && !isSupportedAffiliateUrl(text)) {
    await send(env, ownerId, 'Envie somente um link de afiliada do Mercado Livre, curto ou completo. Não precisa escrever /mlprevia.');
    return;
  }

  let input: { affiliateUrl: string };
  try {
    input = parseInput(raw);
  } catch (error) {
    await send(env, ownerId, '⚠️ ' + escapeHtml(error instanceof Error ? error.message : 'Link inválido.'));
    return;
  }

  await send(env, ownerId, '🔎 Consultando o anúncio público do Mercado Livre…');
  try {
    const accessToken = await getValidMercadoLivreAccessToken(env);
    const preview = await prepareMercadoLivreLinkPreview(input.affiliateUrl, fetch, accessToken);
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
      '<b>Preço atual:</b> ' + money(preview.price),
      '<b>Preço anterior:</b> ' + money(preview.originalPrice),
      '<b>Avaliação:</b> ' + (preview.rating == null ? 'não localizada' : preview.rating.toFixed(1).replace('.', ',') + ' / 5'),
      '<b>Vendas:</b> ' + (preview.sales == null ? 'não localizadas' : preview.sales.toLocaleString('pt-BR')),
      '<b>Imagem:</b> ' + (preview.image ? 'identificada' : 'não identificada'),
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

const SETUP_PAGE_HTML = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>Configurar bot — Garimpei pra Você</title>
<style>
:root{color-scheme:light}*{box-sizing:border-box}body{margin:0;padding:24px 16px;font:16px system-ui,-apple-system,sans-serif;background:#f5f6f8;color:#17202a}
main{max-width:480px;margin:7vh auto;background:#fff;padding:24px;border-radius:18px;box-shadow:0 8px 30px #17202a12}
h1{font-size:22px;margin:0 0 10px}p{line-height:1.5;color:#475569}
label{display:block;font-weight:600;margin:22px 0 8px}input{width:100%;padding:14px;border:1px solid #cbd5e1;border-radius:10px;font:16px system-ui}
button{width:100%;padding:14px;border:0;border-radius:10px;font:600 16px system-ui;margin-top:12px;background:#155eef;color:white}
button.secondary{background:#e8eef8;color:#183153}button:disabled{opacity:.55}
#result{white-space:pre-wrap;overflow-wrap:anywhere;margin-top:18px;padding:12px;border-radius:10px;background:#f1f5f9;min-height:44px}
small{color:#64748b;display:block;margin-top:16px;line-height:1.45}
</style>
</head>
<body><main>
<h1>Configuração do bot Mercado Livre</h1>
<p>Esta página permite verificar e apontar o webhook do Telegram para esta versão de prévia. Nenhuma oferta será publicada.</p>
<label for="secret">SETUP_SECRET do Worker</label>
<input id="secret" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Cole aqui o segredo configurado no Cloudflare">
<button class="secondary" id="check" type="button">Verificar webhook atual</button>
<button class="secondary" id="diagnose" type="button">Diagnosticar configuração do Preview</button>
<button class="secondary" id="shortlink" type="button">Testar redirecionamento meli.la</button>
<button class="secondary" id="socialpage" type="button">Testar conteúdo público do destino do link</button>
<button id="configure" type="button">Configurar webhook nesta versão</button>
<div id="result" role="status" aria-live="polite">O segredo é enviado somente a este Worker, pelo cabeçalho HTTPS. Ele não é salvo nesta página nem colocado no endereço.</div>
<small>Ao configurar, o bot passará a receber mensagens nesta versão de teste. Para voltar à produção, será necessário configurar novamente o webhook de produção.</small>
</main>
<script>
const secret=document.getElementById('secret');
const result=document.getElementById('result');
const check=document.getElementById('check');
const diagnose=document.getElementById('diagnose');
const shortlink=document.getElementById('shortlink');
const socialpage=document.getElementById('socialpage');
const configure=document.getElementById('configure');
async function call(path,method){
 const value=secret.value.trim();
 if(!value){result.textContent='Informe o SETUP_SECRET para continuar.';return}
 check.disabled=true;diagnose.disabled=true;shortlink.disabled=true;socialpage.disabled=true;configure.disabled=true;result.textContent='Aguarde…';
 try{
  const response=await fetch(path,{method,headers:{Authorization:'Bearer '+value,Accept:'application/json'},cache:'no-store'});
  const data=await response.json().catch(()=>({}));
  if(!response.ok||!data.ok)throw new Error(data.error||('Falha HTTP '+response.status));
  if(path==='/setup')result.textContent='Webhook configurado com sucesso para:\\n'+data.webhook+'\\n\\nAgora o bot está apontado para esta versão de prévia.';
   else if(path==='/diagnostics/config')result.textContent='Diagnóstico do Preview (nenhum segredo é exibido):\\nWEBHOOK_SECRET presente: '+data.webhook_secret.present+'\\nComprimento: '+data.webhook_secret.length+'\\nFormato válido: '+data.webhook_secret.format_valid+'\\nCaracteres fora do padrão: '+data.webhook_secret.invalid_character_count+'\\nCódigos dos caracteres inválidos: '+(data.webhook_secret.invalid_character_codepoints.length?data.webhook_secret.invalid_character_codepoints.join(', '):'nenhum')+'\\nEspaço no início/fim: '+data.webhook_secret.has_leading_or_trailing_whitespace+'\\nFormato válido após remover espaços externos: '+data.webhook_secret.trimmed_format_valid+'\\nToken do Telegram presente: '+data.telegram_bot_token_present+'\\n\\nOAuth: \\nClient ID presente: '+data.oauth.client_id_present+'\\nClient Secret presente: '+data.oauth.client_secret_present+'\\nRedirect URI presente: '+data.oauth.redirect_uri_present+'\\nRedirect URI válida: '+data.oauth.redirect_uri_valid+'\\nPKCE habilitado: '+data.oauth.pkce_enabled+'\\nKV disponível: '+data.oauth.kv_binding_present;
  else if(path==='/diagnostics/shortlink')result.textContent='Diagnóstico do link curto (somente leitura):\\n'+JSON.stringify(data,null,2);\n  else if(path==='/diagnostics/social-page')result.textContent='Diagnóstico do destino público (somente leitura):\\n'+JSON.stringify(data,null,2);\n  else result.textContent='Webhook atual:\\n'+(data.webhook||'(nenhum)')+'\\nAtualizações pendentes: '+data.pending_update_count+'\\nÚltimo erro: '+(data.last_error_message||'nenhum');
 }catch(error){result.textContent='Não foi possível concluir: '+(error.message||'erro desconhecido')}
 finally{check.disabled=false;diagnose.disabled=false;shortlink.disabled=false;socialpage.disabled=false;configure.disabled=false;secret.value=''}
}
check.addEventListener('click',()=>call('/diagnostics/webhook','GET'));
 diagnose.addEventListener('click',()=>call('/diagnostics/config','GET'));
shortlink.addEventListener('click',()=>call('/diagnostics/shortlink','GET'));\nsocialpage.addEventListener('click',()=>call('/diagnostics/social-page','GET'));
configure.addEventListener('click',()=>{if(confirm('Isso vai direcionar as mensagens do bot para esta versão de teste. Continuar?'))call('/setup','POST')});
</script>
</body></html>`;

type OAuthStatePayload = { ownerId: string | number; codeVerifier?: string };
type OAuthStateConsumeResult =
  | { status: 'ok'; payload: OAuthStatePayload }
  | { status: 'missing' }
  | { status: 'owner' }
  | { status: 'pkce' };

async function oauthStateRequest(env: Env, path: '/put' | '/consume' | '/refresh/acquire' | '/refresh/release', body: Record<string, unknown>): Promise<any> {
  const stub = env.ML_OAUTH_STATE.get(env.ML_OAUTH_STATE.idFromName('mercadolivre-oauth-state-v1'));
  const response = await stub.fetch(`https://oauth-state.internal${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error('Não foi possível acessar o armazenamento seguro do state OAuth.');
  return response.json();
}
async function putOAuthState(env: Env, state: string, payload: OAuthStatePayload): Promise<void> {
  await oauthStateRequest(env, '/put', { state, payload, expiresAt: Date.now() + 600_000 });
}
async function consumeOAuthState(env: Env, state: string, ownerId: number, requirePkce: boolean): Promise<OAuthStateConsumeResult> {
  return await oauthStateRequest(env, '/consume', { state, ownerId, requirePkce }) as OAuthStateConsumeResult;
}

/** SQLite-backed single-use OAuth state store. Validation and deletion share one synchronous transaction. */
export class MercadoLivreOAuthStateStore {
  private readonly sql: OAuthStateSql;
  constructor(ctx: OAuthStateContext) {
    this.storage = ctx.storage;
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS oauth_states (state TEXT PRIMARY KEY, payload TEXT NOT NULL, expires_at INTEGER NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS oauth_locks (name TEXT PRIMARY KEY, owner TEXT NOT NULL, expires_at INTEGER NOT NULL)');
  }
  async fetch(request: Request): Promise<Response> {
    if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
    const path = new URL(request.url).pathname;
    let body: Record<string, unknown>;
    try { body = await request.json() as Record<string, unknown>; }
    catch { return Response.json({ error: 'invalid_json' }, { status: 400 }); }

    if (path === '/refresh/acquire' || path === '/refresh/release') {
      const name = body.name, owner = body.owner;
      if (name !== 'mercadolivre-token-refresh' || typeof owner !== 'string' ||
          !/^[A-Za-z0-9-]{1,128}$/.test(owner)) {
        return Response.json({ error: 'invalid_input' }, { status: 400 });
      }
      if (path === '/refresh/acquire') {
        const now = body.now, expiresAt = body.expiresAt;
        if (typeof now !== 'number' || !Number.isSafeInteger(now) ||
            typeof expiresAt !== 'number' || !Number.isSafeInteger(expiresAt) || expiresAt <= now) {
          return Response.json({ error: 'invalid_input' }, { status: 400 });
        }
        const acquired = this.ctxTransaction(() => {
          this.sql.exec('DELETE FROM oauth_locks WHERE name = ? AND expires_at <= ?', name, now);
          this.sql.exec('INSERT OR IGNORE INTO oauth_locks (name, owner, expires_at) VALUES (?, ?, ?)', name, owner, expiresAt);
          const row = this.sql.exec('SELECT owner FROM oauth_locks WHERE name = ?', name).toArray()[0];
          return row?.owner === owner;
        });
        return Response.json({ acquired });
      }
      const released = this.ctxTransaction(() =>
        (this.sql.exec('DELETE FROM oauth_locks WHERE name = ? AND owner = ?', name, owner).rowsWritten ?? 0) > 0
      );
      return Response.json({ released });
    }

    if (path === '/put') {
      const state = body.state, payload = body.payload, expiresAt = body.expiresAt;
      if (typeof state !== 'string' || !/^[A-Za-z0-9-]{1,128}$/.test(state) ||
          !payload || typeof payload !== 'object' || typeof expiresAt !== 'number' || !Number.isSafeInteger(expiresAt)) {
        return Response.json({ error: 'invalid_input' }, { status: 400 });
      }
      this.ctxTransaction(() => {
        this.sql.exec('DELETE FROM oauth_states WHERE expires_at <= ?', Date.now());
        this.sql.exec('INSERT OR REPLACE INTO oauth_states (state, payload, expires_at) VALUES (?, ?, ?)', state, JSON.stringify(payload), expiresAt);
      });
      return Response.json({ ok: true });
    }

    if (path === '/consume') {
      const state = body.state, ownerId = Number(body.ownerId), requirePkce = body.requirePkce === true;
      if (typeof state !== 'string' || !/^[A-Za-z0-9-]{1,128}$/.test(state) || !Number.isSafeInteger(ownerId)) {
        return Response.json({ status: 'missing' });
      }
      const result = this.ctxTransaction((): OAuthStateConsumeResult => {
        const row = this.sql.exec('SELECT payload, expires_at FROM oauth_states WHERE state = ?', state).toArray()[0];
        if (!row) return { status: 'missing' };
        const expiresAt = Number(row.expires_at);
        if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
          this.sql.exec('DELETE FROM oauth_states WHERE state = ?', state);
          return { status: 'missing' };
        }
        let payload: OAuthStatePayload;
        try { payload = JSON.parse(String(row.payload)) as OAuthStatePayload; }
        catch { return { status: 'missing' }; }
        if (Number(payload.ownerId) !== ownerId) return { status: 'owner' };
        if (requirePkce && (!payload.codeVerifier || !/^[A-Za-z0-9_-]{43}$/.test(payload.codeVerifier))) return { status: 'pkce' };
        this.sql.exec('DELETE FROM oauth_states WHERE state = ?', state);
        return { status: 'ok', payload };
      });
      return Response.json(result);
    }
    return new Response('Not found', { status: 404 });
  }
  private ctxTransaction<T>(callback: () => T): T { return this.storage.transactionSync(callback); }
  private readonly storage: OAuthStateStorage;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/setup' && request.method === 'GET') {
      return new Response(SETUP_PAGE_HTML, {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store, max-age=0',
          'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
          'x-content-type-options': 'nosniff',
          'referrer-policy': 'no-referrer',
          'x-frame-options': 'DENY',
        },
      });
    }

    if (url.pathname === '/health' && request.method === 'GET') {
      return new Response('Cloudflare preview worker online', { status: 200 });
    }

    if (url.pathname === '/diagnostics/shortlink' && request.method === 'GET') {
      const setupSecret = env.SETUP_SECRET;
      const authorization = request.headers.get('authorization');
      const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
      if (!setupSecret) {
        return Response.json({ ok: false, code: 'SETUP_SECRET_NOT_BOUND' }, { status: 503, headers });
      }
      if (authorization !== `Bearer ${setupSecret}`) {
        return Response.json({ ok: false, code: authorization ? 'SETUP_SECRET_MISMATCH' : 'AUTHORIZATION_HEADER_MISSING' }, { status: 401, headers });
      }

      // Diagnóstico estritamente de leitura: URL fixa, sem parâmetro controlado pelo visitante,
      // sem HTML, sem cookies, sem impersonação de navegador e sem chamadas ao Telegram/API OAuth.
      let current = new URL('https://meli.la/1S67PwD');
      const hops: Array<{ status: number; host: string }> = [];
      const allowedHost = (hostname: string) => {
        const host = hostname.toLowerCase();
        return host === 'meli.la' || host === 'mercadolivre.com.br' || host.endsWith('.mercadolivre.com.br');
      };
      let outcome = 'max_redirects';
      let itemId: string | null = null;
      let contentType: string | null = null;
      let contentLength: string | null = null;
      let canonicalUrl: string | null = null;
      let contentLocation: string | null = null;

      const safeMetadataUrl = (value: string | null, base: URL): string | null => {
        if (!value) return null;
        try {
          const parsed = new URL(value, base);
          if (parsed.protocol !== 'https:' || !allowedHost(parsed.hostname) ||
              (parsed.port && parsed.port !== '443') || parsed.username || parsed.password) return null;
          return parsed.origin + parsed.pathname;
        } catch {
          return null;
        }
      };

      try {
        for (let hop = 0; hop <= 5; hop++) {
          if (current.protocol !== 'https:' || !allowedHost(current.hostname) ||
              (current.port && current.port !== '443') || current.username || current.password) {
            outcome = 'unsafe_redirect';
            break;
          }
          const match = (current.pathname + current.search).match(/\bMLB-?(\d{6,})\b/i);
          if (current.hostname.toLowerCase().endsWith('mercadolivre.com.br') && match) {
            itemId = 'MLB' + match[1];
            outcome = 'item_id_in_redirect_url';
            break;
          }

          const response = await fetch(current.toString(), {
            method: 'GET',
            redirect: 'manual',
            signal: AbortSignal.timeout(10_000),
          });
          hops.push({ status: response.status, host: current.hostname.toLowerCase() });

          if ([301, 302, 303, 307, 308].includes(response.status)) {
            const location = response.headers.get('location');
            if (!location) { outcome = 'redirect_without_location'; break; }
            if (hop === 5) { outcome = 'max_redirects'; break; }
            const next = new URL(location, current);
            if (next.protocol !== 'https:' || !allowedHost(next.hostname) ||
                (next.port && next.port !== '443') || next.username || next.password) {
              outcome = 'unsafe_redirect';
              break;
            }
            current = next;
            continue;
          }

          contentType = response.headers.get('content-type');
          contentLength = response.headers.get('content-length');
          contentLocation = safeMetadataUrl(response.headers.get('content-location'), current);
          const linkHeader = response.headers.get('link') ?? '';
          const canonicalMatch = [...linkHeader.matchAll(/<([^>]+)>\s*;\s*rel="?canonical"?/gi)][0];
          canonicalUrl = safeMetadataUrl(canonicalMatch?.[1] ?? null, current);

          if (response.status === 403) outcome = 'http_403';
          else if (!response.ok) outcome = 'http_error';
          else outcome = 'interstitial_without_item_id';
          break;
        }
      } catch (error) {
        outcome = error instanceof Error && /timeout|abort/i.test(error.name + ' ' + error.message)
          ? 'timeout' : 'network_error';
      }

      return Response.json({
        ok: true,
        target: 'https://meli.la/1S67PwD',
        outcome,
        hops,
        final_host: current.hostname.toLowerCase(),
        final_path: current.pathname,
        content_type: contentType,
        content_length: contentLength,
        canonical_url: canonicalUrl,
        content_location: contentLocation,
        item_id: itemId,
        note: 'Somente GET de redirecionamento e leitura de cabeçalhos HTTP; nenhum conteúdo HTML foi lido e nenhuma mensagem/oferta foi enviada.',
      }, { headers });
    }

    if (url.pathname === '/diagnostics/social-page' && request.method === 'GET') {
      const setupSecret = env.SETUP_SECRET;
      const authorization = request.headers.get('authorization');
      const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
      if (!setupSecret) return Response.json({ ok: false, code: 'SETUP_SECRET_NOT_BOUND' }, { status: 503, headers });
      if (authorization !== `Bearer ${setupSecret}`) {
        return Response.json({ ok: false, code: 'SETUP_SECRET_MISMATCH' }, { status: 401, headers });
      }

      // Resolve o link curto correto e, se houver uma página final HTML do Mercado Livre,
      // lê somente os metadados públicos. Sem cookies, sessão, impersonação ou publicação.
      const allowedHost = (hostname: string) => {
        const host = hostname.toLowerCase();
        return host === 'meli.la' || host === 'mercadolivre.com.br' || host.endsWith('.mercadolivre.com.br');
      };
      let current = new URL('https://meli.la/1S67PwD');
      const hops: Array<{ status: number; host: string }> = [];
      try {
        let response: Response | null = null;
        for (let hop = 0; hop <= 5; hop++) {
          if (current.protocol !== 'https:' || !allowedHost(current.hostname) ||
              (current.port && current.port !== '443') || current.username || current.password) {
            return Response.json({ ok: true, outcome: 'unsafe_redirect', hops, final_host: current.hostname }, { headers });
          }
          response = await fetch(current.toString(), {
            method: 'GET',
            redirect: 'manual',
            headers: { accept: 'text/html' },
            signal: AbortSignal.timeout(12000),
          });
          hops.push({ status: response.status, host: current.hostname.toLowerCase() });
          if ([301, 302, 303, 307, 308].includes(response.status)) {
            const location = response.headers.get('location');
            if (!location) return Response.json({ ok: true, outcome: 'redirect_without_location', hops }, { headers });
            if (hop === 5) return Response.json({ ok: true, outcome: 'max_redirects', hops }, { headers });
            const next = new URL(location, current);
            if (next.protocol !== 'https:' || !allowedHost(next.hostname) ||
                (next.port && next.port !== '443') || next.username || next.password) {
              return Response.json({ ok: true, outcome: 'unsafe_redirect', hops }, { headers });
            }
            current = next;
            continue;
          }
          break;
        }

        if (!response) return Response.json({ ok: true, outcome: 'network_error', hops }, { headers });
        const itemMatch = (current.pathname + current.search).match(/\\bMLB-?(\\d{6,})\\b/i);
        const itemId = itemMatch ? 'MLB' + itemMatch[1] : null;
        if (!response.ok) {
          return Response.json({
            ok: true, outcome: response.status === 403 ? 'http_403' : 'http_error',
            status: response.status, final_host: current.hostname.toLowerCase(),
            final_path: current.pathname, item_id: itemId, hops,
          }, { headers });
        }
        const contentType = response.headers.get('content-type') ?? '';
        if (!contentType.toLowerCase().includes('text/html')) {
          return Response.json({
            ok: true, outcome: 'unexpected_content_type', status: response.status,
            content_type: contentType, final_host: current.hostname.toLowerCase(),
            final_path: current.pathname, item_id: itemId, hops,
          }, { headers });
        }
        const declaredLength = Number(response.headers.get('content-length') ?? 0);
        if (declaredLength > 2_000_000) return Response.json({ ok: true, outcome: 'page_too_large', content_length: declaredLength, hops }, { headers });
        const html = await response.text();
        const htmlBytes = new TextEncoder().encode(html).byteLength;
        if (htmlBytes > 2_000_000) return Response.json({ ok: true, outcome: 'page_too_large', html_bytes: htmlBytes, hops }, { headers });
        const ids = [...new Set([...html.matchAll(/\\bMLB-?(\\d{6,})\\b/gi)].map(match => 'MLB' + match[1]))].slice(0, 30);
        let parsedProduct: ReturnType<typeof parseMercadoLivreProductHtml> | null = null;
        let parserError: string | null = null;
        try { parsedProduct = parseMercadoLivreProductHtml(html); }
        catch (error) { parserError = error instanceof Error ? error.message : 'parser_error'; }
        return Response.json({
          ok: true,
          outcome: itemId || ids.length ? 'item_ids_found_in_public_page' : parsedProduct ? 'product_metadata_found_without_item_id' : 'no_product_metadata_found',
          status: response.status, content_type: contentType, html_bytes: htmlBytes,
          final_host: current.hostname.toLowerCase(), final_path: current.pathname,
          hops, item_ids: [...new Set([...(itemId ? [itemId] : []), ...ids])].slice(0, 30),
          parsed_product: parsedProduct ? {
            name: parsedProduct.name, price: parsedProduct.price,
            original_price: parsedProduct.originalPrice, rating: parsedProduct.rating,
            sales: parsedProduct.sales, image_present: Boolean(parsedProduct.image),
            niche: parsedProduct.niche,
          } : null,
          parser_error: parserError,
          note: 'Link curto e destino público consultados com GET simples; HTML não é armazenado nem exibido. Nenhum cookie, sessão, API de afiliados, Telegram ou publicação foi usado.',
        }, { headers });
      } catch (error) {
        const timedOut = error instanceof Error && /timeout|abort/i.test(error.name + ' ' + error.message);
        return Response.json({ ok: true, outcome: timedOut ? 'timeout' : 'network_error', hops,
          note: 'Não foi possível obter o destino público por requisições simples.' }, { headers });
      }
    }

    if (url.pathname === '/diagnostics/config' && request.method === 'GET') {
      const setupSecret = env.SETUP_SECRET;
      const authorization = request.headers.get('authorization');
      if (!setupSecret) {
        return Response.json({ ok: false, code: 'SETUP_SECRET_NOT_BOUND', error: 'SETUP_SECRET não está disponível neste ambiente Preview.' }, {
          status: 503, headers: { 'cache-control': 'no-store' },
        });
      }
      if (authorization !== `Bearer ${setupSecret}`) {
        return Response.json({ ok: false, code: authorization ? 'SETUP_SECRET_MISMATCH' : 'AUTHORIZATION_HEADER_MISSING', error: 'A autenticação não corresponde ao segredo deste Preview.' }, {
          status: 401, headers: { 'cache-control': 'no-store' },
        });
      }
      const webhookSecret = env.WEBHOOK_SECRET ?? '';
      const redirectUri = env.MERCADOLIVRE_REDIRECT_URI ?? '';
      let redirectUriValid = false;
      if (redirectUri) {
        try {
          const parsedRedirect = new URL(redirectUri);
          redirectUriValid = parsedRedirect.protocol === 'https:' && parsedRedirect.pathname === '/oauth/callback';
        } catch {
          redirectUriValid = false;
        }
      }
      const formatValid = /^[A-Za-z0-9_-]{1,256}$/.test(webhookSecret);
      const invalidCodepoints = Array.from(webhookSecret)
        .filter((char) => !/[A-Za-z0-9_-]/.test(char))
        .map((char) => 'U+' + char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0'));
      return Response.json({
        ok: true,
        environment: 'preview',
        webhook_secret: {
          present: webhookSecret.length > 0,
          length: webhookSecret.length,
          format_valid: formatValid,
          invalid_character_count: invalidCodepoints.length,
          invalid_character_codepoints: [...new Set(invalidCodepoints)],
          has_leading_or_trailing_whitespace: webhookSecret !== webhookSecret.trim(),
          trimmed_format_valid: /^[A-Za-z0-9_-]{1,256}$/.test(webhookSecret.trim()),
        },
        telegram_bot_token_present: Boolean(env.TELEGRAM_BOT_TOKEN),
        oauth: {
          client_id_present: Boolean(env.MERCADOLIVRE_CLIENT_ID),
          client_secret_present: Boolean(env.MERCADOLIVRE_CLIENT_SECRET),
          redirect_uri_present: Boolean(redirectUri),
          redirect_uri_valid: redirectUriValid,
          pkce_enabled: env.MERCADOLIVRE_PKCE_ENABLED === 'true',
          kv_binding_present: Boolean(env.ML_OAUTH_KV),
        },
      }, { headers: { 'cache-control': 'no-store' } });
    }

    if (url.pathname === '/diagnostics/webhook' && request.method === 'GET') {
      const setupSecret = env.SETUP_SECRET;
      const authorization = request.headers.get('authorization');
      if (!setupSecret) {
        return Response.json({ ok: false, code: 'SETUP_SECRET_NOT_BOUND', error: 'SETUP_SECRET não está disponível neste ambiente Preview.' }, {
          status: 503, headers: { 'cache-control': 'no-store' },
        });
      }
      if (authorization !== `Bearer ${setupSecret}`) {
        return Response.json({ ok: false, code: authorization ? 'SETUP_SECRET_MISMATCH' : 'AUTHORIZATION_HEADER_MISSING', error: 'A autenticação não corresponde ao segredo deste Preview.' }, {
          status: 401, headers: { 'cache-control': 'no-store' },
        });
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
      const setupSecret = env.SETUP_SECRET;
      const authorization = request.headers.get('authorization');
      if (!setupSecret) {
        return Response.json({ ok: false, code: 'SETUP_SECRET_NOT_BOUND', error: 'SETUP_SECRET não está disponível neste ambiente Preview.' }, {
          status: 503, headers: { 'cache-control': 'no-store' },
        });
      }
      if (authorization !== `Bearer ${setupSecret}`) {
        return Response.json({ ok: false, code: authorization ? 'SETUP_SECRET_MISMATCH' : 'AUTHORIZATION_HEADER_MISSING', error: 'A autenticação não corresponde ao segredo deste Preview.' }, {
          status: 401, headers: { 'cache-control': 'no-store' },
        });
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
        // Confirma imediatamente o estado real no Telegram; não presume sucesso apenas pelo setWebhook.
        const [verification, identity] = await Promise.all([
          telegram(env, 'getWebhookInfo', {}),
          telegram(env, 'getMe', {}),
        ]);
        const actualWebhook = (verification as { result?: { url?: string } }).result?.url ?? '';
        const bot = (identity as { result?: { id?: number; username?: string } }).result;
        if (actualWebhook !== webhookUrl) {
          throw new Error('Telegram aceitou a solicitação, mas a verificação imediata retornou outro webhook.');
        }
        return Response.json({
          ok: true,
          webhook: actualWebhook,
          bot_username: bot?.username ?? null,
          bot_id: bot?.id ?? null,
          verified: true,
        });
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

