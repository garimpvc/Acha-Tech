import type { Config, QueueItem, Product, State } from './types.ts';
import { addMinutes, inWindow, localDay } from './time.ts';

export type TargetChannel = 'geral' | 'infantil';
export type Decision = { post: true; slots: number } | { post: false; reason: string };

const channelState = (state: State, target: TargetChannel) => state.channelSchedules[target];
const targetNiches = (target: TargetChannel) => target === 'infantil'
  ? new Set(['infantil'])
  : new Set(['organizacao', 'cozinha', 'decoracao']);

/** Decide se esta rodada pode postar, respeitando regras independentes por canal. */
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

/** Seleciona apenas produtos do canal solicitado, sem misturar nichos nem filas manuais. */
export function pickCandidates(state: State, config: Config, now: Date, slots: number, target: TargetChannel = 'geral'): Candidate[] {
  const out: Candidate[] = [];
  for (const item of state.queue.filter((q) => q.status === 'pendente' && (q.target ?? 'geral') === target)) {
    if (out.length >= slots) break;
    out.push({ kind: 'manual', item });
  }
  if (out.length >= slots) return out;
  const cutoff = now.getTime() - config.disparo.naoRepetirProdutoPorDias * 86_400_000;
  const recentPosts = state.posts.filter((p) => p.ok && new Date(p.at).getTime() >= cutoff);
  // Shopee pode devolver o mesmo anúncio com identificadores/links diferentes.
  // Comparamos também o título normalizado para bloquear duplicatas equivalentes.
  const normalizeProductName = (name: string) => name
    .normalize('NFD').replace(/[\\u0300-\\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\\b(kit|jogo|pecas?|unidades?|original)\\b/g, ' ')
    .replace(/\\s+/g, ' ').trim();
  const recent = new Set(recentPosts.map((p) => p.productId));
  const recentNames = new Set(recentPosts.map((p) => normalizeProductName(p.name)).filter(Boolean));
  const allowed = targetNiches(target);
  const lastByNiche = new Map<string, number>();
  for (const p of state.posts) {
    if (!p.ok) continue;
    const t = new Date(p.at).getTime();
    if ((lastByNiche.get(p.niche) ?? 0) < t) lastByNiche.set(p.niche, t);
  }
  const activeNiches = config.nichos.filter((n) => n.ativo && allowed.has(n.id)).map((n) => n.id);
  const pool = state.catalog.products.filter((p) =>
    !recent.has(p.id) &&
    !recentNames.has(normalizeProductName(p.name)) &&
    allowed.has(p.niche) &&
    activeNiches.includes(p.niche),
  );
  const chosen = new Set<string>();
  while (out.length < slots) {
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
