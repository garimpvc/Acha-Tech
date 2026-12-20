const token = process.env.TELEGRAM_ML_PREVIEW_TOKEN;
const ownerId = Number(process.env.TELEGRAM_ML_PREVIEW_OWNER_ID);
if (!token || !Number.isSafeInteger(ownerId) || ownerId <= 0) {
  throw new Error('Configure TELEGRAM_ML_PREVIEW_TOKEN e TELEGRAM_ML_PREVIEW_OWNER_ID nos Secrets do GitHub.');
}

const api = 'https://api.telegram.org/bot' + token;
async function telegram(method, body = {}) {
  const response = await fetch(api + '/' + method, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(35_000),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.ok) {
    throw new Error('Telegram API falhou em ' + method + ' (HTTP ' + response.status + ').');
  }
  return data.result;
}
async function send(chatId, text) {
  await telegram('sendMessage', { chat_id: chatId, text, disable_web_page_preview: true });
}
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"]/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;',
}[char]));
const money = (value) => value == null
  ? 'não localizado'
  : value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

const { prepareMercadoLivreLinkPreview } = await import('../src/mercadolivre-preview.ts');
console.log('Bot isolado de prévias iniciado. Nenhum comando de publicação está habilitado.');

// Não drena a fila na inicialização: isso descartava comandos enviados
// enquanto o runner ainda instalava dependências. A partir daqui, mensagens
// pendentes são processadas normalmente; o dono recebe um aviso de prontidão.
let offset = 0;
const deadline = Date.now() + 8 * 60_000;
await send(ownerId, '🟢 Bot de prévias do Mercado Livre está pronto!\nEnvie: /mlprevia https://meli.la/SEU-LINK\nSe o encurtador der HTTP 403, envie: /mlprevia https://meli.la/SEU-LINK | https://www.mercadolivre.com.br/ LINK-PUBLICO-DO-ANUNCIO\n\nEsta sessão ficará disponível por aproximadamente 8 minutos. Nenhuma publicação será feita.');

while (Date.now() < deadline) {
  const updates = await telegram('getUpdates', {
    offset, timeout: 20, allowed_updates: ['message'],
  });
  for (const update of updates) {
    offset = update.update_id + 1;
    const message = update.message;
    if (!message?.text || message.chat?.type !== 'private') continue;
    if (message.from?.id !== ownerId || message.chat.id !== ownerId) {
      await send(message.chat.id, 'Este bot de prévias é privado.');
      continue;
    }
    const text = message.text.trim();
    const command = text.split(/\s+/)[0].toLowerCase().replace(/@\w+$/, '');
    if (command === '/start' || command === '/ajuda') {
      await send(ownerId,
        '👋 Bot isolado do Garimpei pra Você.\n\nEnvie /mlprevia https://meli.la/SEU-LINK. Se receber HTTP 403, tente /mlprevia https://meli.la/SEU-LINK | https://www.mercadolivre.com.br/ LINK-PUBLICO-DO-ANUNCIO.\n\nEste ambiente apenas consulta e mostra os dados. Publicação está desabilitada.');
      continue;
    }
    if (command === '/mlaprovar' || command === '/mlcancelar') {
      await send(ownerId, '🔒 Neste ambiente de validação, comandos de publicação e aprovação estão desabilitados. Nada será enviado aos canais.');
      continue;
    }
    if (command !== '/mlprevia') {
      await send(ownerId, 'Envie somente: /mlprevia https://meli.la/SEU-LINK');
      continue;
    }
    const commandBody = text.replace(/^\/mlprevia(?:@\w+)?\s*/i, '').trim();
    const [affiliateUrlRaw, fallbackProductUrlRaw, ...extra] = commandBody.split('|').map(part => part.trim());
    const affiliateUrl = affiliateUrlRaw ?? '';
    const fallbackProductUrl = fallbackProductUrlRaw || undefined;
    if (!affiliateUrl || /\s/.test(affiliateUrl) || extra.length > 0 ||
        (fallbackProductUrl && /\s/.test(fallbackProductUrl))) {
      await send(ownerId, 'Formato: /mlprevia https://meli.la/SEU-LINK | https://www.mercadolivre.com.br/LINK-PUBLICO (use o segundo link somente se o primeiro retornar HTTP 403).');
      continue;
    }
    await send(ownerId, '🔎 Consultando o anúncio público do Mercado Livre…');
    try {
      const preview = await prepareMercadoLivreLinkPreview(affiliateUrl, fetch, fallbackProductUrl);
      const details = [
        '🧪 PRÉVIA — NADA SERÁ PUBLICADO',
        '',
        'Produto: ' + escapeHtml(preview.name),
        'Canal sugerido: ' + (preview.niche === 'infantil' ? 'Infantil' : 'Geral'),
        'Preço atual: ' + money(preview.price),
        'Preço anterior: ' + money(preview.originalPrice),
        'Avaliação: ' + (preview.rating == null ? 'não localizada' : preview.rating.toLocaleString('pt-BR')),
        'Vendas: ' + (preview.sales == null ? 'não localizadas' : preview.sales.toLocaleString('pt-BR')),
        'Imagem: ' + (preview.image ?? 'não localizada'),
        '',
        'Link de afiliada preservado:',
        preview.affiliateUrl,
        '',
        'Destino identificado (somente conferência):',
        preview.productUrl,
        '',
        'Legenda sugerida:',
        preview.caption,
        '',
        '🔒 Aprovação e publicação estão desabilitadas neste bot.',
      ].join('\n');
      await send(ownerId, details);
    } catch (error) {
      await send(ownerId, '⚠️ Não consegui gerar a prévia: ' + escapeHtml(error instanceof Error ? error.message : 'erro desconhecido'));
    }
  }
}
console.log('Janela de validação encerrada. Execute novamente o workflow para outra sessão.');
