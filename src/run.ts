
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadConfig, loadEnv } from './config.ts';
import type { Config, Env, QueueItem, PostRecord, Product, State } from './types.ts';
import { ShopeeClient, type FetchLike } from './shopee.ts';
import { TelegramClient } from './telegram.ts';
import { refreshCatalog, normalizeOffer, scoreProduct, passesFilters, matchesNiche, reclassifyCachedCatalog, catalogLimitForNiche, passesDiaperPromotionRule } from './catalog.ts';
import { shouldPost, pickCandidates, registerPost } from './scheduler.ts';
import { buildCaption, escapeHtml, pickHook } from './copy.ts';
import { downloadImage, renderCard } from './card.ts';
import { enrichShopee } from './shopeelink.ts';
import { readShopeeFeedBatch, auditCachedShopeeItemPrice } from './shopee-feed-reader.ts';
import { isShopeeFeedCacheFresh, resolveShopeeDisplayPrices, resolveShopeeFeedSavedAt, resetShopeeDisplayPrices, shopeeAuditLogLevel, verifyShopeeLiveOfferDiscount, verifyShopeeProductPagePrice } from './shopee-feed-pricing.ts';
import { makeShopeeCatalogKey } from './shopee-feed-scan.ts';
import { APP_TAG, fetchReport } from './reports.ts';
import { handleUpdates, ownerOf, reportText } from './bot.ts';
import { loadState, log, saveState } from './store.ts';
import { hoursSince, localDay, localParts } from './time.ts';

export interface RunDeps {
  config: Config;
  env: Env;
  dataPath: string;
  fetcher?: FetchLike;
  now?: () => Date;
  random?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const health = (ok: boolean, msg: string, now: Date) => ({ ok, msg, at: now.toISOString() });

export async function runOnce(deps: RunDeps): Promise<State> {
  const { config, env, dataPath } = deps;
  const fetcher = deps.fetcher ?? fetch;
  const nowFn = deps.now ?? (() => new Date());
  const random = deps.random ?? Math.random;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = nowFn();

  if (!env.dashboardPassword) {
    throw new Error('Falta o segredo DASHBOARD_PASSWORD. Cadastre em Settings > Secrets and variables > Actions.');
  }

  const state = await loadState(dataPath, env.dashboardPassword, now, env.demo);
  state.demo = env.demo;
  state.nicheNames = Object.fromEntries(config.nichos.map((n) => [n.id, n.nome]));

  const shopee = env.shopeeAppId && env.shopeeSecret
    ? new ShopeeClient(env.shopeeAppId, env.shopeeSecret, fetcher, () => nowFn().getTime(), sleep)
    : null;
  const tg = env.telegramToken ? new TelegramClient(env.telegramToken, fetcher) : null;

  // 1) Telegram: identidade do bot e comandos recebidos
  if (tg) {
    try {
      const me = await tg.getMe();
      state.telegram.botUsername = me.username;
      const updates = await tg.getUpdates(state.telegram.offset);
      await handleUpdates(updates, state, config, env, tg, now);
      state.health.telegram = health(
        true,
        state.telegram.channelId || state.telegram.infantilChannelId
          ? `Geral: ${state.telegram.channelTitle ?? 'não conectado'}; Infantil: ${state.telegram.infantilChannelTitle ?? 'não conectado'}`
          : 'Bot ok — falta adicioná-lo como administrador de um canal',
        now,
      );
    } catch (e) {
      state.health.telegram = health(false, (e as Error).message, now);
      log(state, 'erro', (e as Error).message, now);
    }
  } else {
    state.health.telegram = health(false, 'Falta o segredo TELEGRAM_BOT_TOKEN', now);
  }

  // 2) Catálogo Shopee
  if (shopee) {
    const infantCatalogLimit = catalogLimitForNiche('infantil', config);
    const infantCatalogLimitChanged = (state.catalog.infantLimit ?? 0) < infantCatalogLimit;
    const queryFingerprint = config.nichos.map((n) => `${n.id}:${n.palavrasChave.join('|')}`).join('||');
    const catalogQueriesChanged = state.catalog.queryFingerprint !== queryFingerprint;
    if (hoursSince(state.catalog.updatedAt, now) >= config.catalogo.atualizarACadaHoras || state.catalog.products.length === 0 || infantCatalogLimitChanged || catalogQueriesChanged) {
      const r = await refreshCatalog(shopee, config, now, sleep);

      if (r.products.length > 0 || r.errors.length === 0) {
        state.catalog = { updatedAt: now.toISOString(), products: r.products, infantLimit: infantCatalogLimit, queryFingerprint };
      }

      const msg = `Catálogo: ${r.products.length} produtos aprovados de ${r.found} encontrados em ${r.queries} buscas`;

      if (r.errors.length === r.queries) {
        state.health.shopee = health(false, r.errors[0] ?? 'Falha ao consultar a Shopee', now);
        log(state, 'erro', `Shopee: ${r.errors[0]}`, now);
      } else {
        state.health.shopee = health(true, msg, now);
        log(
          state,
          r.errors.length ? 'aviso' : 'info',
          r.errors.length ? `${msg} (${r.errors.length} buscas falharam)` : msg,
          now,
        );
      }
    }
  } else {
    state.health.shopee = health(
      false,
      'Modo manual: mande seus links de afiliado para o bot. O modo automático liga quando você cadastrar SHOPEE_APP_ID e SHOPEE_SECRET (Open API).',
      now,
    );
  }

  // Reclassifica também os registros antigos do catálogo persistido após mudanças nas regras.
  // Não faz chamadas externas: só corrige o destino de produtos já armazenados.
  state.catalog.products = reclassifyCachedCatalog(state.catalog.products, config);

  // 2.1) Feed FULL oficial: cache seller-aware, persistido junto ao estado criptografado.
  if (shopee && env.shopeeFeedId && state.catalog.products.length > 0) {
    const feedState = state.shopeeFeed ?? { cache: null, checkpoint: null, savedAt: null };
    const catalogKey = makeShopeeCatalogKey(state.catalog.products.map((product) => `${product.itemId}:${product.shopId ?? 'unknown'}`));
    const catalogChanged = feedState.checkpoint?.catalogKey !== catalogKey;
    // Migra o cache legado: antes da leitura incremental, as linhas não tinham timestamp próprio.
    const cacheHasRowTimestamps = Object.values(feedState.cache?.byItemShopKey ?? {}).every((item) => Boolean(item.scannedAt));
    const shouldRefreshFeed = !feedState.cache || !feedState.checkpoint || !feedState.checkpoint.complete || catalogChanged || !cacheHasRowTimestamps || hoursSince(feedState.savedAt, now) >= config.catalogo.atualizarACadaHoras;
    if (shouldRefreshFeed) {
      try {
        const allowedItemIds = new Set(state.catalog.products.map((product) => product.itemId));
        const batch = await readShopeeFeedBatch(shopee, env.shopeeFeedId, null, feedState.checkpoint, feedState.cache, now.toISOString(), allowedItemIds, 25000, catalogKey);
        state.shopeeFeed = {
          cache: batch.cache,
          checkpoint: batch.checkpoint,
          savedAt: resolveShopeeFeedSavedAt(batch.checkpoint.complete, now.toISOString()),
        };
        log(state, 'info', `Feed Shopee: ${batch.receivedRows} linhas lidas; ${batch.acceptedRows} ofertas associadas por produto e loja; offset ${batch.checkpoint.nextOffset}${batch.checkpoint.complete ? ' (feed concluído)' : ''}.`, now);
      } catch (e) {
        log(state, 'aviso', `Feed oficial Shopee indisponível; preço anterior ficará oculto: ${(e as Error).message}`, now);
      }
    }
  } else if (shopee && !env.shopeeFeedId) {
    log(state, 'aviso', 'SHOPEE_FEED_ID não configurado; preço anterior e desconto do feed permanecerão ocultos.', now);
  }

  // 3) Relatórios de comissão
  if (shopee && hoursSince(state.reports.updatedAt, now) >= config.relatorios.atualizarACadaHoras) {
    try {
      const days = await fetchReport(shopee, now, config.relatorios.diasParaTras, config.fusoHorario);
      state.reports.days = { ...state.reports.days, ...days };
      state.reports.updatedAt = now.toISOString();
      state.health.reports = health(true, `Relatório atualizado (${Object.keys(days).length} dias com vendas)`, now);
    } catch (e) {
      state.health.reports = health(false, (e as Error).message, now);
      log(state, 'aviso', `Relatório: ${(e as Error).message}`, now);
    }
  }

  // 4) Postagem independente: Geral só recebe Organização/Cozinha/Decoração; Infantil só recebe Infantil.
  if (tg) {
    for (const target of ['geral', 'infantil'] as const) {
      const channelId = target === 'geral' ? state.telegram.channelId : state.telegram.infantilChannelId;
      if (!channelId) {
        log(state, 'aviso', `Canal ${target} ainda não conectado; rodada ignorada.`, now);
        continue;
      }
      const decision = shouldPost(state, config, now, target);
      if (!decision.post) {
        log(state, 'aviso', `Postagem ${target} não executada: ${decision.reason}`, now);
        continue;
      }
      const feedCache = state.shopeeFeed?.cache;
      const feedWindowHours = config.catalogo.atualizarACadaHoras;
      const feedCacheFresh = isShopeeFeedCacheFresh(state.shopeeFeed?.savedAt, now, feedWindowHours);
      const eligibleShopeeItemKeys = new Set(
        feedCacheFresh
          ? Object.entries(feedCache?.byItemShopKey ?? {})
              .filter(([, item]) => isShopeeFeedCacheFresh(item.scannedAt, now, feedWindowHours))
              .map(([key]) => key)
          : [],
      );
      const candidates = pickCandidates(state, config, now, decision.slots, target, eligibleShopeeItemKeys);
      if (!candidates.length) {
        log(state, 'aviso', `Postagem ${target} liberada, mas sem produtos compatíveis. Catálogo: ${state.catalog.products.length} produto(s).`, now);
        continue;
      }
      let posted = 0;
      for (const c of candidates) {
        const rec = c.kind === 'manual'
          ? await postManual(c.item, state, config, tg, shopee, fetcher, now)
          : await postShopee(c.product, state, config, env, shopee, tg, fetcher, now, random);
        if (!rec) continue;
        state.posts.push(rec);
        if (rec.ok) {
          posted++;
          state.consecutiveFailures = 0;
          registerPost(state, config, now, random, target);
        } else {
          state.consecutiveFailures++;
          log(state, 'erro', `Falha ao postar em ${target} "${rec.name}": ${rec.error}`, now);
          if (state.consecutiveFailures >= config.disparo.pausarAposFalhasSeguidas) {
            state.paused = { telegram: true, reason: `${state.consecutiveFailures} falhas consecutivas no Telegram` };
            log(state, 'erro', `Automação pausada após ${state.consecutiveFailures} falhas consecutivas no Telegram.`, now);
            const owner = ownerOf(state, env);
            if (owner) await tg.sendMessage(owner, `⏸️ Pausei a postagem automaticamente após ${state.consecutiveFailures} falhas consecutivas no Telegram.\n\nÚltimo erro: ${escapeHtml(rec.error ?? '')}\n\nCorrija a permissão/conexão do bot e envie /retomar para voltar a publicar.`).catch(() => {});
            break;
          }
        }
      }
      if (posted) log(state, 'info', `${posted} post(s) publicado(s) no canal ${target}`, now);
      if (state.paused.telegram) break;
    }
  }

  // 5) Resumo diário para você
  const owner = ownerOf(state, env);
  const today = localDay(now, config.fusoHorario);

  if (
    tg &&
    owner &&
    localParts(now, config.fusoHorario).hour >= config.relatorios.horaDoResumoDiario &&
    state.reports.lastSummaryDay !== today
  ) {
    const postsToday = state.posts.filter(
      (p) => p.ok && localDay(new Date(p.at), config.fusoHorario) === today,
    ).length;

    await tg
      .sendMessage(
        owner,
        `🌙 <b>Resumo do dia</b>\n\nPosts publicados hoje: ${postsToday}\n\n${reportText(state, config, now)}`,
      )
      .then(() => {
        state.reports.lastSummaryDay = today;
      })
      .catch((e) => log(state, 'aviso', `Resumo diário: ${(e as Error).message}`, now));
  }

  state.lastRunAt = now.toISOString();
  await saveState(dataPath, state, env.dashboardPassword);
  return state;
}

async function revalidate(
  p: Product,
  config: Config,
  shopee: ShopeeClient | null,
  now: Date,
): Promise<Product | null> {
  if (!shopee) return p;

  try {
    const nodes = await shopee.productOffers({ itemId: p.itemId, limit: 50 });
    // Registros antigos sem shopId não podem escolher arbitrariamente o primeiro vendedor.
    const matchingOffer = p.shopId
      ? nodes.find((offer) => String(offer.shopId ?? '') === p.shopId)
      : undefined;
    const fresh = matchingOffer
      ? normalizeOffer(matchingOffer, p.niche, now.toISOString())
      : null;

    if (!fresh) return null;
    const niche = config.nichos.find((n) => n.id === p.niche);
    if (!niche || !matchesNiche(fresh.name, niche) || !passesFilters(fresh, niche.id === 'infantil' ? { ...config.filtros, precoMinimo: config.filtros.precoMinimoInfantil, precoMaximo: config.filtros.precoMaximoInfantil } : config.filtros)) return null;

    fresh.index = scoreProduct(fresh, config.pesosDoIndice);
    return fresh;
  } catch {
    // Sem revalidação ao vivo, não publicar preço nem desconto possivelmente desatualizados.
    return null;
  }
}

export async function sendShopeeOffer(
  tg: TelegramClient,
  destinationId: number,
  caption: string,
  link: string,
  photo: Buffer | null,
  image: string | null,
): Promise<void> {
  if (photo) {
    await tg.sendOffer(destinationId, caption, link, 'Ver na Shopee', photo);
  } else if (image) {
    await tg.sendOffer(destinationId, caption, link, 'Ver na Shopee', image);
  } else {
    await tg.sendText(destinationId, caption, link, 'Ver na Shopee');
  }
}

async function postShopee(
  product: Product,
  state: State,
  config: Config,
  env: Env,
  shopee: ShopeeClient | null,
  tg: TelegramClient,
  fetcher: FetchLike,
  now: Date,
  random: () => number,
): Promise<PostRecord | null> {
  const p = await revalidate(product, config, shopee, now);

  if (!p) {
    state.catalog.products = state.catalog.products.filter((x) => x.id !== product.id);
    const reason = product.shopId ? 'preço, estoque ou filtros mudaram' : 'registro antigo sem identificador do vendedor';
    log(state, 'info', `Descartado na revalidação (${reason}; será necessário atualizar o catálogo): ${product.name}`, now);
    return null;
  }

  // Preserva os valores da API ao vivo; nenhum percentual é exibido sem preço anterior confirmado.
  const liveCurrentPrice = p.price;
  const liveDiscountRate = p.discount;
  let confirmedDiscount = 0;
  resetShopeeDisplayPrices(p);
  if (shopee && p.shopId) {
    try {
      // Cache vencido (inclusive após falha de atualização) nunca valida preço anterior.
      const feedCache = isShopeeFeedCacheFresh(
        state.shopeeFeed?.savedAt,
        now,
        config.catalogo.atualizarACadaHoras,
      ) ? state.shopeeFeed?.cache ?? null : null;
      const audit = await auditCachedShopeeItemPrice(shopee, feedCache, p.itemId, p.shopId, now, config.catalogo.atualizarACadaHoras);
      // A taxa de desconto da oferta exata vem da API oficial ao vivo. Ela pode ser
      // exibida mesmo quando a página não fornece um preço anterior legível; nesse caso,
      // nunca publicamos "De R$ X". O preço anterior exige confirmação adicional na página.
      const liveRateVerification = liveCurrentPrice !== null
        ? verifyShopeeLiveOfferDiscount({
            priceMin: liveCurrentPrice,
            priceMax: p.priceMax ?? liveCurrentPrice,
            priceDiscountRate: liveDiscountRate,
          })
        : null;
      let verified = liveRateVerification?.verified ? liveRateVerification : null;
      let verificationSource = verified ? 'api-oficial-oferta-exata' : 'nenhuma';
      if (liveCurrentPrice !== null && liveDiscountRate >= 5) {
        const page = await enrichShopee(p.productLink, fetcher, liveCurrentPrice, liveDiscountRate);
        const hasVariants = p.priceMax !== null && Math.abs(p.priceMax - liveCurrentPrice) > 0.01;
        const pageVerification = verifyShopeeProductPagePrice(
          liveCurrentPrice,
          page.originalPrice,
          liveDiscountRate,
          hasVariants,
        );
        if (pageVerification.verified && pageVerification.originalPrice !== null) {
          verified = pageVerification;
          verificationSource = 'pagina-oficial+api';
        }
      }

      // Feed e API continuam auditados. A API pode liberar somente o percentual;
      // "De R$ X por R$ Y" só aparece quando a página confirma o preço anterior.
      const displayPrices = verified
        ? resolveShopeeDisplayPrices(liveDiscountRate, verified)
        : { originalPrice: null, discount: 0 };
      confirmedDiscount = verified?.verified ? verified.discount : 0;
      if (verified?.verified) p.price = verified.currentPrice;
      p.originalPrice = displayPrices.originalPrice;
      // Preserva integralmente o percentual que já veio da oferta da API; esta correção
      // não recalcula, valida, arredonda nem substitui o campo discount.
      p.discount = liveDiscountRate;
      log(
        state,
        shopeeAuditLogLevel(verified?.verified),
        `Auditoria de preço Shopee ${p.itemId}/${p.shopId}: status=${audit.status}; fonte=${verificationSource}; API=${JSON.stringify(audit.live)}; Feed=${JSON.stringify(audit.feed)}; validação=${verified?.reason ?? 'not-verified'}; preço anterior exibido=${p.originalPrice ?? 'não'}; desconto exibido=${p.discount}%.`,
        now,
      );
    } catch (e) {
      log(state, 'aviso', `Auditoria de preço Shopee falhou para ${p.itemId}/${p.shopId}; preço anterior oculto: ${(e as Error).message}`, now);
    }
  }

  // Fraldas só seguem para publicação quando API/Feed ou página oficial confirmam
  // desconto real de pelo menos 5%; sem auditoria válida, a oferta é descartada.
  if (!passesDiaperPromotionRule(p.name, confirmedDiscount)) {
    state.catalog.products = state.catalog.products.filter((item) => item.id !== product.id);
    log(state, 'info', `Fralda descartada: desconto oficial não confirmado ou inferior a 5% (${p.name}); removida do catálogo até a próxima atualização.`, now);
    return null;
  }

  const postId = `p${now.getTime().toString(36)}${state.posts.length}`;
  const base: PostRecord = {
    id: postId,
    at: now.toISOString(),
    channel: 'telegram',
    marketplace: 'shopee',
    productId: p.id,
    name: p.name,
    price: p.price,
    link: '',
    niche: p.niche,
    index: p.index,
    ok: false,
  };

  try {
    let link: string;

    try {
      link = shopee
        ? await shopee.shortLink(p.productLink, [APP_TAG, 'tg', p.niche, postId])
        : p.offerLink ?? p.productLink;
    } catch (e) {
      if (!p.offerLink) throw e;
      link = p.offerLink;
      log(state, 'aviso', `Link curto falhou, usando o link de oferta da Shopee: ${(e as Error).message}`, now);
    }

    base.link = link;

    // Chamada padronizada e neutra para todos os produtos; sem geração contextual por IA.
    const hook = pickHook(p.niche, 0, p.name);

    const caption = buildCaption({
      hook,
      name: p.name,
      price: p.price,
      originalPrice: p.originalPrice,
      discount: p.discount,
      rating: p.rating,
      sales: p.sales,
      link,
    });

    const photo = await buildPhoto(
      config,
      {
        name: p.name,
        price: p.price,
        originalPrice: p.originalPrice,
        discount: p.discount,
        rating: p.rating,
        sales: p.sales,
        image: p.image,
      },
      fetcher,
    );

    const destinationId = p.niche === 'infantil' ? state.telegram.infantilChannelId : state.telegram.channelId;
    if (!destinationId) throw new Error(`Canal de destino não conectado para o nicho ${p.niche}`);
    await sendShopeeOffer(tg, destinationId, caption, link, photo, p.image);

    return { ...base, ok: true };
  } catch (e) {
    return { ...base, ok: false, error: (e as Error).message };
  }
}

/** Posta um link de afiliado que você mandou para o bot, exatamente como veio. */
async function postManual(
  item: QueueItem,
  state: State,
  config: Config,
  tg: TelegramClient,
  shopee: ShopeeClient | null,
  fetcher: FetchLike,
  now: Date,
): Promise<PostRecord | null> {
  // Sempre consulta a página: mesmo quando nome, preço e imagem vieram preenchidos,
  // o preço anterior pode estar disponível apenas nos dados da página oficial.
  const info = await enrichShopee(item.link, fetcher, item.price);
  item.title = item.title ?? info.title;
  item.price = item.price ?? info.price;
  item.image = item.image ?? info.image;
  // Links manuais não têm vínculo confiável entre feed e vendedor; não exibir preço anterior.
  item.originalPrice = null;
  if (!item.title || item.price === null || !item.image) {
    if (info.itemId && shopee && (!item.title || item.price === null || !item.image)) {
      try {
        const offers = await shopee.productOffers({ itemId: info.itemId, limit: 1 });
        const offer = offers[0];
        if (offer) {
          item.title = item.title ?? offer.productName ?? null;
          item.image = item.image ?? offer.imageUrl ?? null;
          const apiPrice = Number(offer.priceMin);
          if (item.price === null && Number.isFinite(apiPrice) && apiPrice > 0) item.price = apiPrice;
        }
      } catch (e) {
        log(state, 'aviso', `Consulta do item ${info.itemId} na API de afiliados falhou: ${(e as Error).message}`, now);
      }
    }
  }

  if (!item.title) {
    item.status = 'falhou';
    item.note = 'Não foi possível identificar o nome do produto pelo link.';
    log(state, 'aviso', `Link não identificado; publicação bloqueada: ${item.link}`, now);
    if (state.telegram.ownerId) {
      await tg.sendMessage(
        state.telegram.ownerId,
        [
          '⚠️ Não consegui identificar o produto desse link da Shopee Vídeo, então não publiquei uma oferta genérica.',
          '',
          'Reenvie o link com o nome do produto e, se souber, o preço:',
          '<code>LINK | nome do produto | preço atual</code>',
          '',
          `Link recebido: ${escapeHtml(item.link)}`,
        ].join('\n'),
      ).catch(() => {});
    }
    return null;
  }

  const name = item.title;

  // Segurança de nicho: links manuais também precisam pertencer ao canal escolhido.
  // Se não for possível classificar pelo título, a oferta é bloqueada (nunca publicada por aproximação).
  const target = item.target ?? 'geral';
  const matchingNiche = config.nichos.find((n) =>
    n.ativo &&
    (target === 'infantil' ? n.id === 'infantil' : ['organizacao', 'cozinha', 'decoracao'].includes(n.id)) &&
    matchesNiche(name, n),
  );
  if (!matchingNiche) {
    item.status = 'falhou';
    item.note = `Produto fora do nicho permitido para o canal ${target} ou não classificável com segurança.`;
    log(state, 'aviso', `Publicação manual bloqueada por nicho no canal ${target}: ${name}`, now);
    if (state.telegram.ownerId) {
      await tg.sendMessage(
        state.telegram.ownerId,
        `⚠️ Não publiquei “${escapeHtml(name)}”: o produto não corresponde com segurança ao nicho do canal ${target === 'infantil' ? 'Infantil' : 'Geral'}.`,
      ).catch(() => {});
    }
    return null;
  }

  const base: PostRecord = {
    id: item.id,
    at: now.toISOString(),
    channel: 'telegram',
    marketplace: 'shopee',
    productId: `manual:${item.link}`,
    name,
    price: item.price,
    link: item.link,
    niche: matchingNiche.id,
    index: null,
    ok: false,
  };

  try {
    const caption = buildCaption({
      hook: pickHook('manual', now.getMinutes()),
      name,
      price: item.price,
      originalPrice: item.originalPrice,
      discount: undefined,
      coupon: item.coupon,
      couponLink: item.couponLink,
      link: item.link,
    });

    const photo = await buildPhoto(
      config,
      {
        name,
        price: item.price,
        originalPrice: item.originalPrice,
        discount: undefined,
        image: item.image,
      },
      fetcher,
    );

    const destinationId = item.target === 'infantil' ? state.telegram.infantilChannelId : state.telegram.channelId;
    if (!destinationId) throw new Error(`Canal de destino ${item.target ?? 'geral'} não conectado`);
    if (photo) {
      await tg.sendOffer(destinationId, caption, item.link, 'Ver na Shopee', photo);
    } else if (item.image) {
      await tg.sendOffer(destinationId, caption, item.link, 'Ver na Shopee', item.image);
    } else {
      await tg.sendText(destinationId, caption, item.link, 'Ver na Shopee');
    }

    item.status = 'postado';
    return { ...base, ok: true };
  } catch (e) {
    item.status = 'falhou';
    item.note = (e as Error).message;
    return { ...base, ok: false, error: (e as Error).message };
  }
}

async function buildPhoto(
  config: Config,
  i: {
    name: string;
    price: number | null;
    originalPrice?: number | null;
    discount?: number;
    rating?: number | null;
    sales?: number;
    image: string | null;
  },
  fetcher: FetchLike,
): Promise<Buffer | null> {
  try {
    const img = await downloadImage(i.image, fetcher);
    if (!img) return null;
    return await renderCard({
      brand: config.marca,
      brandColor: config.corDaMarca,
      ...i,
      image: img,
    });
  } catch {
    return null;
  }
}

// Execução direta: `tsx src/run.ts`
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const env = loadEnv();
  const config = loadConfig();
  const dataPath = resolve(
    process.env.ACHA_DATA_PATH ?? (env.demo ? 'publish-demo/data.enc.json' : 'publish/data.enc.json'),
  );

  const run = async () => {
    let fetcher: FetchLike | undefined;

    if (env.demo) {
      const { createDemoFetch } = await import('./demo.ts');
      fetcher = createDemoFetch();
      env.shopeeAppId = 'demo';
      env.shopeeSecret = 'demo';
      env.telegramToken = 'demo';
    }

    const state = await runOnce({
      config,
      env,
      dataPath,
      fetcher,
      sleep: env.demo ? async () => {} : undefined,
    });

    console.log(`Rodada concluída. Catálogo: ${state.catalog.products.length} · posts registrados: ${state.posts.length}`);
  };

  run().catch((e) => {
    console.error(`✖ ${(e as Error).message}`);
    process.exit(1);
  });
}
