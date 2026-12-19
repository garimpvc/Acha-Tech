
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
  '/agora — libera a próxima rodada dos dois canais',
  '/mlprevia LINK — cria prévia privada de uma oferta do Mercado Livre',
  '/mlaprovar ID — publica a prévia escolhida no canal sugerido',
  '/mlcancelar ID — cancela uma prévia pendente',
  '/mlstatus [ID] — consulta prévias pendentes e publicações incertas',
  '/geral — direciona os próximos links manuais para o canal geral',
  '/infantil — direciona os próximos links manuais para o canal infantil',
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
  const channelStatus = (target: 'geral' | 'infantil') => {
    const schedule = state.channelSchedules[target];
    const count = schedule.day === today ? schedule.countToday : 0;
    const nextAt = schedule.nextPostAt ? new Date(schedule.nextPostAt) : null;
    const next = nextAt && nextAt.getTime() > now.getTime()
      ? new Intl.DateTimeFormat('pt-BR', { timeZone: config.fusoHorario, hour: '2-digit', minute: '2-digit' }).format(nextAt)
      : 'próxima rodada elegível';
    return `${count}/${config.disparo.tetoDiarioPorCanal} hoje · próximo: ${next}`;
  };
  const lines = [
    '<b>Status do Garimpei pra Você</b>',
    '',
    `Canal Geral: ${state.telegram.channelTitle ? escapeHtml(state.telegram.channelTitle) : 'não conectado'}`,
    `Canal Infantil: ${state.telegram.infantilChannelTitle ? escapeHtml(state.telegram.infantilChannelTitle) : 'não conectado'}`,
    `Destino dos próximos links manuais: ${state.telegram.manualTarget === 'infantil' ? 'Infantil' : 'Geral'}`,
    `Postagem: ${state.paused.telegram ? `pausada (${escapeHtml(state.paused.reason ?? 'manual')})` : 'ligada'}`,
    `Agenda Geral: ${state.telegram.channelId ? channelStatus('geral') : 'canal não conectado'}`,
    `Agenda Infantil: ${state.telegram.infantilChannelId ? channelStatus('infantil') : 'canal não conectado'}`,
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

export async function handleUpdates(updates: TgUpdate[], state: State, config: Config, env: Env, tg: TelegramClient, now: Date, persistState: () => Promise<void>): Promise<void> {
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
        const infant = m.chat.username?.toLowerCase() === 'garimpeipravocinfantil' || /infantil/i.test(m.chat.title ?? '');
        if (infant) {
          if (state.telegram.channelId === m.chat.id) { state.telegram.channelId = null; state.telegram.channelTitle = null; }
          state.telegram.infantilChannelId = m.chat.id;
          state.telegram.infantilChannelTitle = m.chat.title ?? 'canal infantil';
        } else {
          if (state.telegram.infantilChannelId === m.chat.id) continue;
          if (state.telegram.channelId && state.telegram.channelId !== m.chat.id) {
            log(state, 'aviso', `Canal "${m.chat.title}" não conectado: o destino Geral já está cadastrado e foi preservado.`, now);
            await tg.sendMessage(m.from.id, '⚠️ O canal Geral já está cadastrado. Não alterei esse destino. Para cadastrar o Infantil, use o canal com o nome de usuário @garimpeipravocinfantil.').catch(() => {});
            continue;
          }
          state.telegram.channelId = m.chat.id;
          state.telegram.channelTitle = m.chat.title ?? 'canal geral';
        }
        if (!owner) state.telegram.ownerId = m.from.id;
        const destination = infant ? 'Infantil' : 'Geral';
        log(state, 'info', `Canal ${destination} conectado: ${m.chat.title}`, now);
        await tg.sendMessage(m.from.id, `✅ Canal <b>${escapeHtml(m.chat.title ?? '')}</b> conectado como destino ${destination}.`).catch(() => {});
      } else if (m.new_chat_member.status === 'left' || m.new_chat_member.status === 'kicked' || m.new_chat_member.status === 'member') {
        if (m.chat.id === state.telegram.infantilChannelId) {
          state.telegram.infantilChannelId = null;
          state.telegram.infantilChannelTitle = null;
          log(state, 'aviso', `O bot deixou de ser administrador do canal Infantil "${m.chat.title}"`, now);
        } else if (m.chat.id === state.telegram.channelId) {
          state.telegram.channelId = null;
          state.telegram.channelTitle = null;
          log(state, 'aviso', `O bot deixou de ser administrador do canal Geral "${m.chat.title}"`, now);
        }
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
        state.channelSchedules.geral.nextPostAt = null;
        state.channelSchedules.infantil.nextPostAt = null;
        state.schedule.nextPostAt = null;
        await tg.sendMessage(msg.chat.id, 'Ok! Liberei a próxima rodada dos dois canais (se estiverem conectados e dentro da janela).');
        break;
      case '/mlprevia': {
        try {
          const affiliateUrl = text.replace(/^\/mlprevia(@\w+)?\s*/i, '').trim();
          if (!affiliateUrl || /\s/.test(affiliateUrl)) throw new Error('Envie somente o link curto de afiliada do Mercado Livre.');
          if ((state.mercadoLivrePublishedLinks ?? []).includes(affiliateUrl)) throw new Error('Este link já foi publicado pelo bot.');
          if ((state.mercadoLivrePending ?? []).some((p) => p.affiliateUrl === affiliateUrl)) throw new Error('Este link já tem uma prévia aguardando aprovação.');
          const preview = await prepareMercadoLivreLinkPreview(affiliateUrl);
          const id = 'ml' + now.getTime().toString(36) + Math.random().toString(36).slice(2, 5);
          state.mercadoLivrePending ??= [];
          state.mercadoLivrePending.push({
            id, affiliateUrl: preview.affiliateUrl, productUrl: preview.productUrl,
            name: preview.name, price: preview.price, originalPrice: preview.originalPrice,
            rating: preview.rating ?? null, sales: preview.sales ?? null,
            niche: preview.niche === 'infantil' ? 'infantil' : 'geral',
            image: preview.image ?? null, caption: preview.caption, createdAt: now.toISOString(), publicationStatus: 'pendente',
          });
          const details = [
            '<b>Produto identificado:</b> ' + escapeHtml(preview.name),
            '<b>Canal sugerido:</b> ' + (preview.niche === 'infantil' ? 'Infantil' : 'Geral'),
            '<b>Preço atual:</b> ' + (preview.price !== null ? brl(preview.price) : 'não localizado na página'),
            '<b>Preço anterior:</b> ' + (preview.originalPrice !== null ? brl(preview.originalPrice) : 'não localizado na página'),
            '<b>Avaliação:</b> ' + (preview.rating !== null && preview.rating !== undefined ? preview.rating.toFixed(1).replace('.', ',') : 'não localizada'),
            '<b>Vendas:</b> ' + (preview.sales !== null && preview.sales !== undefined ? preview.sales.toLocaleString('pt-BR') : 'não localizadas'),
          ];
          await tg.sendMessage(msg.chat.id, [
            '<b>🧪 PRÉVIA DO MERCADO LIVRE — AGUARDANDO SUA APROVAÇÃO</b>', '',
            ...details, '',
            '<b>Destino identificado:</b> ' + escapeHtml(preview.productUrl),
            '<b>Link de afiliada preservado:</b> ' + escapeHtml(preview.affiliateUrl), '',
            preview.caption, '',
            '<b>ID desta prévia:</b> <code>' + id + '</code>',
            'Para publicar somente depois de conferir, envie: <code>/mlaprovar ' + id + '</code>',
            'Para descartar: <code>/mlcancelar ' + id + '</code>',
            '⚠️ Nada foi publicado ainda.',
          ].join('\n'));
        } catch (e) {
          await tg.sendMessage(msg.chat.id, '⚠️ ' + escapeHtml((e as Error).message) + '\n\nEnvie assim:\n<code>/mlprevia https://meli.la/SEU-LINK</code>');
        }
        break;
      }
      case '/mlaprovar': {
        const id = text.replace(/^\/mlaprovar(@\w+)?\s*/i, '').trim();
        const pending = (state.mercadoLivrePending ?? []).find((p) => p.id === id);
        if (!pending) {
          await tg.sendMessage(msg.chat.id, 'Não encontrei uma prévia pendente com esse ID. Gere outra com /mlprevia LINK.');
          break;
        }
        if (pending.publicationStatus === 'publicando') {
          await tg.sendMessage(msg.chat.id, '⚠️ Esta oferta já entrou em etapa de publicação e ficou com resultado incerto. Não vou tentar novamente para evitar duplicidade. Confira o canal antes de qualquer nova ação.');
          break;
        }
        const createdAt = new Date(pending.createdAt).getTime();
        if (!Number.isFinite(createdAt) || now.getTime() < createdAt || now.getTime() - createdAt > 30 * 60_000) {
          state.mercadoLivrePending = state.mercadoLivrePending.filter((p) => p.id !== id);
          await tg.sendMessage(msg.chat.id, 'Esta prévia expirou após 30 minutos. Gere uma nova com /mlprevia LINK para conferir os dados atuais.');
          break;
        }
        if ((state.mercadoLivrePublishedLinks ?? []).includes(pending.affiliateUrl)) {
          state.mercadoLivrePending = state.mercadoLivrePending.filter((p) => p.id !== id);
          await tg.sendMessage(msg.chat.id, 'Este link já consta como publicado. Não vou duplicá-lo.');
          break;
        }
        const destinationId = pending.niche === 'infantil' ? state.telegram.infantilChannelId : state.telegram.channelId;
        const destinationName = pending.niche === 'infantil' ? 'Infantil' : 'Geral';
        if (!destinationId) {
          await tg.sendMessage(msg.chat.id, 'Não publiquei: o canal ' + destinationName + ' não está conectado ao bot.');
          break;
        }
        let persistedBeforeSend = false;
        try {
          // Grava o estado antes do envio. Se o processo cair após o Telegram aceitar,
          // o rascunho continuará bloqueado como resultado incerto, sem reenvio automático.
          pending.publicationStatus = 'publicando';
          await persistState();
          persistedBeforeSend = true;
          if (pending.image) {
            await tg.sendOffer(destinationId, pending.caption, pending.affiliateUrl, 'Ver no Mercado Livre', pending.image);
          } else {
            await tg.sendText(destinationId, pending.caption, pending.affiliateUrl, 'Ver no Mercado Livre');
          }
          state.mercadoLivrePublishedLinks ??= [];
          state.mercadoLivrePublishedLinks.push(pending.affiliateUrl);
          state.mercadoLivrePending = state.mercadoLivrePending.filter((p) => p.id !== id);
          log(state, 'info', 'Oferta do Mercado Livre publicada no canal ' + destinationName + ': ' + pending.name, now);
          await tg.sendMessage(msg.chat.id, '✅ Oferta publicada no canal ' + destinationName + '.');
        } catch (e) {
          if (!persistedBeforeSend) {
            pending.publicationStatus = 'pendente';
            await tg.sendMessage(msg.chat.id, '⚠️ Não enviei a oferta porque não consegui salvar a proteção contra duplicidade. Tente novamente mais tarde. Detalhe: ' + escapeHtml((e as Error).message));
          } else {
            await tg.sendMessage(msg.chat.id, '⚠️ Não consegui confirmar o resultado da publicação. Para evitar duplicidade, bloqueei uma nova tentativa automática. Confira o canal antes de qualquer nova ação. Detalhe: ' + escapeHtml((e as Error).message));
          }
        }
        break;
      }
      case '/mlstatus': {
        const id = text.replace(/^\/mlstatus(@\\w+)?\\s*/i, '').trim();
        const pending = state.mercadoLivrePending ?? [];
        const selected = id ? pending.filter((p) => p.id === id) : pending;
        if (!selected.length) {
          await tg.sendMessage(msg.chat.id, id
            ? 'Não encontrei uma prévia pendente com esse ID.'
            : 'Não há prévias pendentes do Mercado Livre.');
          break;
        }
        const lines = selected.slice(0, 20).map((p) => {
          const status = p.publicationStatus === 'publicando'
            ? '⚠️ PUBLICAÇÃO INCERTA — confira o canal; não reenvie'
            : '🕒 aguardando aprovação';
          return '<b>' + escapeHtml(p.name) + '</b>\nID: <code>' + escapeHtml(p.id) + '</code>\n' + status;
        });
        await tg.sendMessage(msg.chat.id, '<b>Status das prévias do Mercado Livre</b>\n\n' + lines.join('\n\n'));
        break;
      }
      case '/mlcancelar': {
        const id = text.replace(/^\/mlcancelar(@\w+)?\s*/i, '').trim();
        const pending = (state.mercadoLivrePending ?? []).find((p) => p.id === id);
        if (pending?.publicationStatus === 'publicando') {
          await tg.sendMessage(msg.chat.id, '⚠️ Não posso cancelar automaticamente esta oferta porque o envio já foi iniciado e o resultado é incerto. Confira o canal para evitar duplicidade.');
          break;
        }
        const before = (state.mercadoLivrePending ?? []).length;
        state.mercadoLivrePending = (state.mercadoLivrePending ?? []).filter((p) => p.id !== id);
        await tg.sendMessage(msg.chat.id, before === state.mercadoLivrePending.length ? 'Não encontrei essa prévia pendente.' : 'Prévia cancelada. Nada foi publicado.');
        break;
      }
      case '/geral':
        state.telegram.manualTarget = 'geral';
        await tg.sendMessage(msg.chat.id, 'Os próximos links manuais irão para o canal Geral.');
        break;
      case '/infantil':
        state.telegram.manualTarget = 'infantil';
        await tg.sendMessage(msg.chat.id, 'Os próximos links manuais irão para o canal Infantil.');
        break;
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
      target: state.telegram.manualTarget ?? 'geral',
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
