
import type { Config, Env, State } from './types.ts';
import type { TelegramClient, TgUpdate } from './telegram.ts';
import { parseLinks } from './shopeelink.ts';
import { brl, escapeHtml } from './copy.ts';
import { summarize } from './reports.ts';
import { localDay } from './time.ts';
import { log } from './store.ts';
import { prepareMercadoLivreLinkPreview } from './mercadolivre-preview.ts';

export const HELP = [
  '<b>Garimpei pra Você — comandos</b>',
  '',
  '/status — como está o robô agora',
  '/relatorio — comissões de ontem, 7 e 30 dias',
  '/pausar — para de postar',
  '/retomar — volta a postar',
  '/agora — posta na próxima rodada, sem esperar o intervalo',
  '/mlprevia LINK — identifica o produto e monta uma prévia privada do Mercado Livre, sem publicar',
  '/fila — mostra os links que você mandou e ainda vão sair',
  '/limpar — esvazia a fila de links',
  '',
  '<b>Para adicionar produtos:</b>',
  'Envie um link de afiliado da Shopee por linha. Só o link já basta:',
  '<code>LINK</code>',
  '',
  'Se o link não mostrar o nome do produto automaticamente, envie assim:',
  '<code>LINK | nome do produto | preço atual</code>',
  'Também aceita preço anterior, cupom e link do cupom.',
  '<code>LINK | nome | preço atual | preço anterior | cupom | link do cupom</code>',
  '',
  'Links da Shopee Vídeo também podem ser enviados. Se o bot não conseguir identificar o produto, ele vai pedir o nome em vez de publicar uma oferta genérica.',
  '',
  'O robô lê seus comandos periodicamente; a resposta pode levar alguns minutos.',
].join('\n');

export function ownerOf(state: State, env: Env): number | null {
  return env.telegramOwnerId ?? state.telegram.ownerId;
}

export function statusText(state: State, config: Config, now: Date): string {
  const today = localDay(now, config.fusoHorario);
  const count = state.schedule.day === today ? state.schedule.countToday : 0;
  const scheduledAt = state.schedule.nextPostAt ? new Date(state.schedule.nextPostAt) : null;
  const next = scheduledAt && scheduledAt.getTime() > now.getTime()
    ? new Intl.DateTimeFormat('pt-BR', { timeZone: config.fusoHorario, hour: '2-digit', minute: '2-digit' }).format(scheduledAt)
    : scheduledAt
      ? 'horário previsto já passou; aguardando a próxima rodada automática'
      : 'na próxima rodada automática';
  const lines = [
    '<b>Status do Garimpei pra Você</b>',
    '',
    `Canal: ${state.telegram.channelTitle ? escapeHtml(state.telegram.channelTitle) : 'não conectado — adicione o bot como administrador do canal'}`,
    `Postagem: ${state.paused.telegram ? `pausada (${escapeHtml(state.paused.reason ?? 'manual')})` : 'ligada'}`,
    `Posts hoje: ${count}/${config.disparo.tetoDiarioPorCanal}`,
    `Próximo post: ${state.paused.telegram ? '—' : next}`,
    `Produtos no catálogo: ${state.catalog.products.length}`,
    `Seus links na fila: ${state.queue.filter((m) => m.status === 'pendente').length}`,
  ];
  const errs = state.log.filter((l) => l.level === 'erro').slice(-2);
  if (errs.length) lines.push('', '<b>Últimos erros</b>', ...errs.map((e) => `• ${escapeHtml(e.msg)}`));
  return lines.join('\n');
}

export function reportText(state: State, config: Config, now: Date): string {
  if (!state.reports.updatedAt) return 'O relatório de comissões aparece quando a Open API da Shopee estiver liberada. Enquanto isso, veja suas comissões no portal de afiliados da Shopee.';
  const today = localDay(now, config.fusoHorario);
  const yesterday = localDay(new Date(now.getTime() - 86_400_000), config.fusoHorario);
  const y = state.reports.days[yesterday];
  const w = summarize(state.reports.days, today, 7);
  const m = summarize(state.reports.days, today, 30);
  return [
    '<b>Comissões Shopee</b>',
    '',
    `Ontem: ${brl(y?.commission ?? 0)} · ${y?.orders ?? 0} pedidos`,
    `7 dias: ${brl(w.commission)} · ${w.orders} pedidos`,
    `30 dias: ${brl(m.commission)} · ${m.orders} pedidos`,
    '',
    `Vindo do Garimpei pra Você (30 dias): ${brl(m.appCommission)} · ${m.appOrders} pedidos`,
    '',
    'Valores estimados; a Shopee confirma depois da entrega.',
  ].join('\n');
}

export async function handleUpdates(updates: TgUpdate[], state: State, config: Config, env: Env, tg: TelegramClient, now: Date): Promise<void> {
  for (const u of updates) {
    state.telegram.offset = Math.max(state.telegram.offset, u.update_id + 1);

    if (u.my_chat_member) {
      const m = u.my_chat_member;
      const isTarget = m.chat.type === 'channel' || m.chat.type === 'supergroup' || m.chat.type === 'group';
      if (!isTarget) continue;
      const owner = ownerOf(state, env);
      if (m.new_chat_member.status === 'administrator') {
        if (owner && m.from.id !== owner) {
          log(state, 'aviso', `Bot adicionado em "${m.chat.title}" por outra pessoa — ignorado`, now);
          continue;
        }
        state.telegram.channelId = m.chat.id;
        state.telegram.channelTitle = m.chat.title ?? 'canal';
        if (!owner) state.telegram.ownerId = m.from.id;
        log(state, 'info', `Canal conectado: ${m.chat.title}`, now);
        await tg.sendMessage(m.from.id, `✅ Canal <b>${escapeHtml(m.chat.title ?? '')}</b> conectado. O Garimpei pra Você vai começar a postar dentro da janela de horário.`).catch(() => {});
      } else if ((m.new_chat_member.status === 'left' || m.new_chat_member.status === 'kicked' || m.new_chat_member.status === 'member') && m.chat.id === state.telegram.channelId) {
        state.telegram.channelId = null;
        state.telegram.channelTitle = null;
        log(state, 'aviso', `O bot deixou de ser administrador de "${m.chat.title}"`, now);
      }
      continue;
    }

    const msg = u.message;
    if (!msg?.text || msg.chat.type !== 'private' || !msg.from) continue;
    const text = msg.text.trim();
    const cmd = text.split(/\s+/)[0].toLowerCase().replace(/@\w+$/, '');
    let owner = ownerOf(state, env);

    if (!owner && cmd === '/start') {
      state.telegram.ownerId = msg.from.id;
      owner = msg.from.id;
      log(state, 'info', 'Dono do bot registrado', now);
      await tg.sendMessage(
        msg.chat.id,
        `Oi! Eu sou o robô do <b>Garimpei pra Você</b> e agora só obedeço você.\n\nPróximo passo: crie um canal no Telegram, entre em Administradores e adicione este bot com permissão de postar.\n\n${HELP}`,
      );
      continue;
    }
    if (msg.from.id !== owner) {
      await tg.sendMessage(msg.chat.id, 'Este bot é privado.').catch(() => {});
      continue;
    }

    switch (cmd) {
      case '/start':
      case '/ajuda':
      case '/help':
        await tg.sendMessage(msg.chat.id, HELP);
        break;
      case '/status':
        await tg.sendMessage(msg.chat.id, statusText(state, config, now));
        break;
      case '/relatorio':
        await tg.sendMessage(msg.chat.id, reportText(state, config, now));
        break;
      case '/pausar':
        state.paused = { telegram: true, reason: 'pausado por você' };
        log(state, 'info', 'Postagem pausada pelo dono', now);
        await tg.sendMessage(msg.chat.id, '⏸ Postagem pausada. Mande /retomar para voltar.');
        break;
      case '/retomar':
        state.paused = { telegram: false, reason: null };
        state.consecutiveFailures = 0;
        log(state, 'info', 'Postagem retomada pelo dono', now);
        await tg.sendMessage(msg.chat.id, '▶️ Postagem retomada.');
        break;
      case '/agora':
        state.schedule.nextPostAt = null;
        await tg.sendMessage(msg.chat.id, 'Ok! Vou postar na próxima rodada (se estiver dentro da janela de horário).');
        break;
      case '/mlprevia': {
        try {
          const affiliateUrl = text.replace(/^\\/mlprevia(@\\w+)?\\s*/i, '').trim();
          if (!affiliateUrl || /\\s/.test(affiliateUrl)) {
            throw new Error('Envie somente o link curto de afiliada do Mercado Livre.');
          }
          const preview = await prepareMercadoLivreLinkPreview(affiliateUrl);
          const details = [
            `<b>Produto identificado:</b> ${escapeHtml(preview.name)}`,
            `<b>Canal sugerido:</b> ${preview.niche === 'infantil' ? 'Infantil' : 'Geral'}`,
            `<b>Preço atual:</b> ${preview.price !== null ? brl(preview.price) : 'não localizado na página'}`,
            `<b>Preço anterior:</b> ${preview.originalPrice !== null ? brl(preview.originalPrice) : 'não localizado na página'}`,
            `<b>Avaliação:</b> ${preview.rating !== null && preview.rating !== undefined ? preview.rating.toFixed(1).replace('.', ',') : 'não localizada'}`,
            `<b>Vendas:</b> ${preview.sales !== null && preview.sales !== undefined ? preview.sales.toLocaleString('pt-BR') : 'não localizadas'}`,
          ];
          await tg.sendMessage(msg.chat.id, [
            '<b>🧪 PRÉVIA DO MERCADO LIVRE — NÃO PUBLICADA</b>',
            '',
            ...details,
            '',
            `<b>Destino identificado:</b> ${escapeHtml(preview.productUrl)}`,
            '<b>Link de afiliado preservado:</b> ' + escapeHtml(preview.affiliateUrl),
            '',
            preview.caption,
            '',
            '⚠️ Esta é somente uma prévia privada. Nada foi enviado aos canais nem entrou na fila. Confira os dados antes de qualquer publicação.',
          ].join('\\n'));
        } catch (e) {
          await tg.sendMessage(msg.chat.id, `⚠️ ${escapeHtml((e as Error).message)}\\n\\nEnvie assim:\\n<code>/mlprevia https://meli.la/SEU-LINK</code>`);
        }
        break;
      }
      case '/fila': {
        const pend = state.queue.filter((m) => m.status === 'pendente');
        await tg.sendMessage(
          msg.chat.id,
          pend.length ? `<b>Seus links na fila (${pend.length})</b>\n\n${pend.slice(0, 30).map((m, i) => `${i + 1}. ${escapeHtml(m.title ?? m.link)}`).join('\n')}` : 'A fila está vazia. Cole links de afiliado da Shopee aqui para agendar.',
        );
        break;
      }
      case '/limpar': {
        const n = state.queue.filter((m) => m.status === 'pendente').length;
        state.queue = state.queue.filter((m) => m.status !== 'pendente');
        await tg.sendMessage(msg.chat.id, `🧹 Fila esvaziada (${n} links removidos).`);
        break;
      }
      case '/add':
        await addLinks(text, state, tg, msg.chat.id, now);
        break;
      default:
        if (/https?:\/\//.test(text)) await addLinks(text, state, tg, msg.chat.id, now);
        else await tg.sendMessage(msg.chat.id, `Não entendi.\n\n${HELP}`);
    }
  }
}

async function addLinks(text: string, state: State, tg: TelegramClient, chatId: number, now: Date): Promise<void> {
  const { items, invalid } = parseLinks(text);
  let added = 0;
  let dup = 0;

  for (const it of items) {
    if (state.queue.some((m) => m.link === it.link && m.status === 'pendente')) {
      dup++;
      continue;
    }
    state.queue.push({
      id: `m${now.getTime().toString(36)}${state.queue.length}`,
      link: it.link,
      title: it.title,
      price: it.price,
      originalPrice: it.originalPrice,
      coupon: it.coupon,
      couponLink: it.couponLink,
      image: null,
      addedAt: now.toISOString(),
      status: 'pendente',
    });
    added++;
  }

  if (added) log(state, 'info', `${added} link(s) seu(s) adicionado(s) à fila`, now);
  const parts: string[] = [];
  if (added) parts.push(`✅ ${added} produto(s) na fila. Eles saem respeitando o intervalo e o limite diário.`);
  if (dup) parts.push(`${dup} já estava(m) na fila.`);
  if (invalid.length) parts.push(`⚠️ ${invalid.length} link(s) não são da Shopee e foram ignorados.`);
  if (!parts.length) parts.push('Não encontrei nenhum link da Shopee nessa mensagem.');
  await tg.sendMessage(chatId, parts.join('\n\n'));
}
