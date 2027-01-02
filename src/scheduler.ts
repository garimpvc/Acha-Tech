import type { Config, QueueItem, Product, State } from './types.ts';
import { addMinutes, inWindow, localDay } from './time.ts';
import { productFamily, sameProductIdentity } from './product-identity.ts';
import { classifyInfantProduct, isPetProductTitle, matchesNiche } from './catalog.ts';

export type TargetChannel = 'geral' | 'infantil';
export type Decision = { post: true; slots: number } | { post: false; reason: string };

const channelState = (state: State, target: TargetChannel) => state.channelSchedules[target];
const targetNiches = (target: TargetChannel) => target === 'infantil'
  ? new Set(['infantil'])
  : new Set(['organizacao', 'cozinha', 'decoracao', 'achadinhos']);

export function shouldPost(state: State, config: Config, now: Date, target: TargetChannel = 'geral'): Decision {
  const d = config.disparo;
  const channelId = target === 'infantil' ? state.telegram.infantilChannelId : state.telegram.channelId;
  if (state.paused.telegram) return { post: false, reason: `pausado (${state.paused.reason ?? 'manual'})` };
  if (!channelId) return { post: false, reason: `canal ${target} não conectado` };
  if (!inWindow(now, config.fusoHorario, d.janelaInicio, d.janelaFim)) return { post: false, reason: 'fora da janela de horário' };
  const schedule = channelState(state, target);
  const today = localDay(now, config.fusoHorario);
  const count = schedule.day === today ? schedule.countToday : 0;
  if (count >= d.tetoDiarioPorCanal) return { post: false, reason: `teto diário atingido (${count}/${d.tetoDiarioPorCanal})` };
  if (schedule.nextPostAt && now < new Date(schedule.nextPostAt)) return { post: false, reason: `canal ${target}: aguardando o próximo intervalo` };
  return { post: true, slots: Math.min(d.produtosPorRodada, d.tetoDiarioPorCanal - count) };
}

export function nextInterval(config: Config, now: Date, random: () => number = Math.random): Date {
  const { intervaloMinMinutos: min, intervaloMaxMinutos: max } = config.disparo;
  return addMinutes(now, min + Math.round(random() * (max - min)));
}

export function registerPost(state: State, config: Config, now: Date, random: () => number = Math.random, target: TargetChannel = 'geral'): void {
  const schedule = channelState(state, target);
  const today = localDay(now, config.fusoHorario);
  if (schedule.day !== today) { schedule.day = today; schedule.countToday = 0; }
  schedule.countToday += 1;
  schedule.nextPostAt = nextInterval(config, now, random).toISOString();
  if (target === 'geral') state.schedule = { ...schedule };
}

export type Candidate = { kind: 'manual'; item: QueueItem } | { kind: 'shopee'; product: Product };

function belongsToTarget(niche: string, target: TargetChannel): boolean {
  return niche === 'manual' || targetNiches(target).has(niche);
}

function alreadyPosted(state: State, target: TargetChannel, cutoff: number, candidate: { id?: string; name: string }): boolean {
  return state.posts.some((post) =>
    post.ok &&
    new Date(post.at).getTime() >= cutoff &&
    belongsToTarget(post.niche, target) &&
    sameProductIdentity({ id: post.productId, name: post.name }, candidate),
  );
}

function familyAlreadyPosted(state: State, target: TargetChannel, cutoff: number, name: string): boolean {
  const family = productFamily(name);
  if (!family) return false;
  return state.posts.some((post) =>
    post.ok &&
    new Date(post.at).getTime() >= cutoff &&
    belongsToTarget(post.niche, target) &&
    productFamily(post.name) === family,
  );
}

function linkAlreadyPosted(state: State, target: TargetChannel, cutoff: number, link: string): boolean {
  return state.posts.some((post) =>
    post.ok &&
    new Date(post.at).getTime() >= cutoff &&
    belongsToTarget(post.niche, target) &&
    post.link === link,
  );
}

/** Seleciona itens manuais e automáticos com proteção semântica e rotação de famílias saturadas. */
export function pickCandidates(state: State, config: Config, now: Date, slots: number, target: TargetChannel = 'geral', eligibleShopeeItemKeys?: ReadonlySet<string>): Candidate[] {
  const out: Candidate[] = [];
  const cutoff = now.getTime() - config.disparo.naoRepetirProdutoPorDias * 86_400_000;
  const chosen: Array<{ id?: string; name: string }> = [];
  const chosenLinks = new Set<string>();

  for (const item of state.queue.filter((q) => q.status === 'pendente' && (q.target ?? 'geral') === target)) {
    if (out.length >= slots) break;
    if (chosenLinks.has(item.link) || linkAlreadyPosted(state, target, cutoff, item.link)) continue;
    if (!item.title) {
      out.push({ kind: 'manual', item });
      chosenLinks.add(item.link);
      continue;
    }
    const candidate = { id: `manual:${item.link}`, name: item.title };
    if (target === 'geral' && isPetProductTitle(candidate.name) && (
      state.posts.some((post) => post.ok && belongsToTarget(post.niche, target) &&
        isPetProductTitle(post.name) && new Date(post.at).getTime() >= now.getTime() - 86_400_000) ||
      chosen.some((p) => isPetProductTitle(p.name))
    )) continue;
    if (
      alreadyPosted(state, target, cutoff, candidate) ||
      familyAlreadyPosted(state, target, cutoff, candidate.name) ||
      chosen.some((p) => sameProductIdentity(p, candidate) || (productFamily(p.name) && productFamily(p.name) === productFamily(candidate.name)))
    ) continue;
    out.push({ kind: 'manual', item });
    chosen.push(candidate);
    chosenLinks.add(item.link);
  }

  const allowed = targetNiches(target);
  const lastByNiche = new Map<string, number>();
  for (const p of state.posts) {
    if (!p.ok || !belongsToTarget(p.niche, target)) continue;
    const t = new Date(p.at).getTime();
    if ((lastByNiche.get(p.niche) ?? 0) < t) lastByNiche.set(p.niche, t);
  }
  const activeNiches = config.nichos.filter((n) => n.ativo && allowed.has(n.id)).map((n) => n.id);
  const lastByInfantCategory = new Map<string, number>();
  if (target === 'infantil') {
    for (const post of state.posts) {
      if (!post.ok || !belongsToTarget(post.niche, target)) continue;
      const category = classifyInfantProduct(post.name);
      if (!category) continue;
      const postedAt = new Date(post.at).getTime();
      if (postedAt > (lastByInfantCategory.get(category) ?? 0)) lastByInfantCategory.set(category, postedAt);
    }
  }
  const catalogPool = state.catalog.products.filter((p) => {
    const nicheConfig = config.nichos.find((n) => n.id === p.niche);
    return allowed.has(p.niche) &&
    activeNiches.includes(p.niche) &&
    (p.niche !== 'decoracao' || !/\bcortinas?\b/i.test(p.name) || (!!nicheConfig && matchesNiche(p.name, nicheConfig))) &&
    !alreadyPosted(state, target, cutoff, { id: p.id, name: p.name }) &&
    !familyAlreadyPosted(state, target, cutoff, p.name) &&
    !(target === 'geral' && isPetProductTitle(p.name) && (
      state.posts.some((post) => post.ok && belongsToTarget(post.niche, target) &&
        isPetProductTitle(post.name) && new Date(post.at).getTime() >= now.getTime() - 86_400_000) ||
      chosen.some((c) => isPetProductTitle(c.name))
    )) &&
    !chosen.some((c) => sameProductIdentity(c, { id: p.id, name: p.name }) ||
      (productFamily(c.name) && productFamily(c.name) === productFamily(p.name)));
  });
  const feedBackedPool = eligibleShopeeItemKeys
    ? catalogPool.filter((p) => p.shopId && eligibleShopeeItemKeys.has(`${p.itemId}:${p.shopId}`))
    : catalogPool;
  // Prioriza produtos cobertos pelo Feed; se não houver nenhum disponível para
  // este canal, mantém a cadência e deixa postShopee ocultar descontos não verificados.
  const pool = feedBackedPool.length ? feedBackedPool : catalogPool;
  const selected: Product[] = [];
  while (out.length < slots) {
    const order = [...activeNiches].sort((a, b) => (lastByNiche.get(a) ?? 0) - (lastByNiche.get(b) ?? 0));
    let picked: Product | undefined;
    for (const niche of order) {
      // Evita ficar preso sempre ao primeiro colocado: alterna entre os melhores candidatos disponíveis.
      let ranked = pool.filter((p) =>
        p.niche === niche &&
        !selected.some((s) => sameProductIdentity({ id: s.id, name: s.name }, { id: p.id, name: p.name }) ||
          (productFamily(s.name) && productFamily(s.name) === productFamily(p.name))),
      ).sort((a, b) => b.index - a.index);
      if (target === 'infantil' && ranked.length) {
        const categories = [...new Set(ranked.map((p) => classifyInfantProduct(p.name)).filter((c): c is NonNullable<typeof c> => c !== null))];
        if (categories.length > 1) {
          const oldest = Math.min(...categories.map((category) => lastByInfantCategory.get(category) ?? 0));
          const leastRecentlyUsed = categories.filter((category) => (lastByInfantCategory.get(category) ?? 0) === oldest);
          const rotation = Math.floor(now.getTime() / 900_000) % leastRecentlyUsed.length;
          const chosenCategory = leastRecentlyUsed[rotation];
          ranked = ranked.filter((p) => classifyInfantProduct(p.name) === chosenCategory);
        }
      }
      if (ranked.length) {
        const rotation = Math.floor(now.getTime() / 900_000) % Math.min(ranked.length, 20);
        picked = ranked.slice(0, Math.min(ranked.length, 20))[rotation];
      }
      if (picked) break;
    }
    if (!picked) break;
    selected.push(picked);
    chosen.push({ id: picked.id, name: picked.name });
    lastByNiche.set(picked.niche, now.getTime() + out.length);
    if (target === 'infantil') {
      const category = classifyInfantProduct(picked.name);
      if (category) lastByInfantCategory.set(category, now.getTime() + out.length);
    }
    out.push({ kind: 'shopee', product: picked });
  }
  return out;
}
