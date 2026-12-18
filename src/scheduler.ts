import type { Config, QueueItem, Product, State } from './types.ts';
import { addMinutes, inWindow, localDay } from './time.ts';

export type Decision = { post: true; slots: number } | { post: false; reason: string };

/** Decide se esta rodada pode postar, respeitando pausa, canal, janela, intervalo e teto diário. */
export function shouldPost(state: State, config: Config, now: Date): Decision {
  const d = config.disparo;
  if (state.paused.telegram) return { post: false, reason: `pausado (${state.paused.reason ?? 'manual'})` };
  if (!state.telegram.channelId && !state.telegram.infantilChannelId) return { post: false, reason: 'nenhum canal do Telegram conectado' };
  if (!inWindow(now, config.fusoHorario, d.janelaInicio, d.janelaFim)) return { post: false, reason: 'fora da janela de horário' };
  const today = localDay(now, config.fusoHorario);
  const count = state.schedule.day === today ? state.schedule.countToday : 0;
  if (count >= d.tetoDiarioPorCanal) return { post: false, reason: `teto diário atingido (${count}/${d.tetoDiarioPorCanal})` };
  if (state.schedule.nextPostAt && now < new Date(state.schedule.nextPostAt)) {
    return { post: false, reason: 'aguardando o próximo intervalo' };
  }
  return { post: true, slots: Math.min(d.produtosPorRodada, d.tetoDiarioPorCanal - count) };
}

export function nextInterval(config: Config, now: Date, random: () => number = Math.random): Date {
  const { intervaloMinMinutos: min, intervaloMaxMinutos: max } = config.disparo;
  const minutes = min + Math.round(random() * (max - min));
  return addMinutes(now, minutes);
}

export function registerPost(state: State, config: Config, now: Date, random: () => number = Math.random): void {
  const today = localDay(now, config.fusoHorario);
  if (state.schedule.day !== today) {
    state.schedule.day = today;
    state.schedule.countToday = 0;
  }
  state.schedule.countToday += 1;
  state.schedule.nextPostAt = nextInterval(config, now, random).toISOString();
}

export type Candidate = { kind: 'manual'; item: QueueItem } | { kind: 'shopee'; product: Product };

/**
 * Escolhe os próximos produtos: primeiro os links que você mandou para o bot,
 * depois os do catálogo automático (Open API) de maior índice, alternando nichos e sem repetir produto dentro do prazo.
 */
export function pickCandidates(state: State, config: Config, now: Date, slots: number): Candidate[] {
  const out: Candidate[] = [];
  // Prioriza os links enviados pela dona do canal; completa as vagas com o catálogo automático.
  for (const item of state.queue.filter((q) => q.status === 'pendente' && (q.target === 'infantil' ? state.telegram.infantilChannelId : state.telegram.channelId))) {
    if (out.length >= slots) break;
    out.push({ kind: 'manual', item });
  }
  if (out.length >= slots) return out;
  const cutoff = now.getTime() - config.disparo.naoRepetirProdutoPorDias * 86_400_000;
  const recent = new Set(state.posts.filter((p) => p.ok && new Date(p.at).getTime() >= cutoff).map((p) => p.productId));
  const lastByNiche = new Map<string, number>();
  for (const p of state.posts) {
    if (!p.ok) continue;
    const t = new Date(p.at).getTime();
    if ((lastByNiche.get(p.niche) ?? 0) < t) lastByNiche.set(p.niche, t);
  }
  const generalNiches = new Set(['organizacao', 'cozinha', 'decoracao']);
  const activeNiches = config.nichos
    .filter((n) => n.ativo && (
      n.id === 'infantil'
        ? Boolean(state.telegram.infantilChannelId)
        : generalNiches.has(n.id) && Boolean(state.telegram.channelId)
    ))
    .map((n) => n.id);
  const pool = state.catalog.products.filter((p) => !recent.has(p.id) && activeNiches.includes(p.niche));
  const chosen = new Set<string>();
  while (out.length < slots) {
    // nicho postado há mais tempo primeiro
    const order = [...activeNiches].sort((a, b) => (lastByNiche.get(a) ?? 0) - (lastByNiche.get(b) ?? 0));
    let picked: Product | undefined;
    for (const niche of order) {
      picked = pool.filter((p) => p.niche === niche && !chosen.has(p.id)).sort((a, b) => b.index - a.index)[0];
      if (picked) break;
    }
    if (!picked) break;
    chosen.add(picked.id);
    lastByNiche.set(picked.niche, now.getTime() + out.length);
    out.push({ kind: 'shopee', product: picked });
  }
  return out;
}
