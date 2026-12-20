import { prepareMercadoLivreLinkPreview } from '../../../src/mercadolivre-preview.ts';

interface Env {
  TELEGRAM_BOT_TOKEN: string;
  TELEGRAM_OWNER_ID: string;
  WEBHOOK_SECRET: string;
  SETUP_SECRET: string;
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
}[char]));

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

function parseInput(raw: string): { affiliateUrl: string; fallbackProductUrl?: string } {
  const text = raw.trim().replace(/^\/mlprevia(?:@\w+)?\s*/i, '').trim();
  const parts = text.split('|').map((part) => part.trim());
  const affiliateUrl = parts[0] ?? '';
  const fallbackProductUrl = parts[1] || undefined;
  if (parts.length > 2 || !/^https:\/\/meli\.la\//i.test(affiliateUrl) ||
      /\s/.test(affiliateUrl) || (fallbackProductUrl &&
      (!/^https:\/\/([a-z0-9-]+\.)*mercadolivre\.com\.br\//i.test(fallbackProductUrl) || /\s/.test(fallbackProductUrl)))) {
    throw new Error('Envie somente o link curto do Mercado Livre. Se o encurtador retornar HTTP 403, acrescente | e o link público do anúncio.');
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
  if (command === '/start' || command === '/ajuda' || command === '/help') {
    await send(env, ownerId, [
      '👋 <b>Bot de prévias do Garimpei pra Você</b>',
      '',
      'Agora você pode enviar somente o link curto de afiliada do Mercado Livre — sem comando.',
      'Se o encurtador retornar HTTP 403, envie o link curto, uma barra vertical (|) e o link público do anúncio.',
      '',
      '🔒 Este bot apenas consulta e mostra prévias. Não aprova nem publica ofertas.',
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
    const preview = await prepareMercadoLivreLinkPreview(input.affiliateUrl, fetch, input.fallbackProductUrl);
    const details = [
      '<b>🧪 PRÉVIA DO MERCADO LIVRE — NADA SERÁ PUBLICADO</b>',
      '',
      '<b>Produto:</b> ' + escapeHtml(preview.name),
      '<b>Canal sugerido:</b> ' + (preview.niche === 'infantil' ? 'Infantil' : 'Geral'),
      '<b>Preço atual:</b> ' + money(preview.price),
      '<b>Preço anterior:</b> ' + money(preview.originalPrice),
      '<b>Avaliação:</b> ' + (preview.rating == null ? 'não localizada' : preview.rating.toLocaleString('pt-BR')),
      '<b>Vendas:</b> ' + (preview.sales == null ? 'não localizadas' : preview.sales.toLocaleString('pt-BR')),
      '<b>Imagem:</b> ' + (preview.image ? 'localizada' : 'não localizada'),
      '',
      '<b>Link de afiliada preservado:</b>',
      escapeHtml(preview.affiliateUrl),
      '',
      '<b>Legenda sugerida:</b>',
      preview.caption,
      '',
      '🔒 Aprovação e publicação continuam desabilitadas neste teste.',
    ].join('\n');
    await send(env, ownerId, details);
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

    if (url.pathname === '/setup' && request.method === 'POST') {
      if (!env.SETUP_SECRET || request.headers.get('authorization') !== `Bearer ${env.SETUP_SECRET}`) {
        return new Response('Unauthorized', { status: 401 });
      }
      if (!env.TELEGRAM_BOT_TOKEN || !env.WEBHOOK_SECRET) {
        return new Response('Missing Telegram configuration', { status: 503 });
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
      } catch {
        // Return success to Telegram after a handled update to avoid endless retries.
        // User-visible failures are sent by handleMessage whenever possible.
      }
      return new Response('ok');
    }

    return new Response('Not found', { status: 404 });
  },
};
