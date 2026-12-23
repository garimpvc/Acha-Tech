import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { open, seal, type Sealed } from './crypto.ts';
import type { LogEntry, State } from './types.ts';

export function emptyState(now: Date, demo = false): State {
  return {
    version: 1,
    createdAt: now.toISOString(),
    lastRunAt: null,
    demo,
    nicheNames: {},
    telegram: { offset: 0, ownerId: null, channelId: null, channelTitle: null, infantilChannelId: null, infantilChannelTitle: null, manualTarget: 'geral', botUsername: null },
    paused: { telegram: false, reason: null },
    consecutiveFailures: 0,
    catalog: { updatedAt: null, products: [] },
    queue: [],
    mercadoLivrePending: [],
    mercadoLivrePublishedLinks: [],
    posts: [],
    schedule: { nextPostAt: null, day: null, countToday: 0 },
    channelSchedules: { geral: { nextPostAt: null, day: null, countToday: 0 }, infantil: { nextPostAt: null, day: null, countToday: 0 } },
    reports: { updatedAt: null, days: {}, lastSummaryDay: null },
    health: { shopee: null, telegram: null, reports: null },
    log: [],
  };
}

export async function loadState(path: string, password: string, now: Date, demo = false): Promise<State> {
  if (!existsSync(path)) return emptyState(now, demo);
  const sealed = JSON.parse(readFileSync(path, 'utf8')) as Sealed;
  const s = await open<State>(sealed, password);
  // completa campos novos de versões futuras
  const empty = emptyState(now, demo);
  const telegram = { ...empty.telegram, ...s.telegram };
  // Migra o único canal legado quando o título salvo identifica claramente o Infantil.
  const legacyWasInfantil = !telegram.infantilChannelId && !!telegram.channelId && /infantil/i.test(telegram.channelTitle ?? '');
  if (legacyWasInfantil) {
    telegram.infantilChannelId = telegram.channelId;
    telegram.infantilChannelTitle = telegram.channelTitle;
    telegram.channelId = null;
    telegram.channelTitle = null;
  }
  const oldSchedule = s.schedule ?? empty.schedule;
  const channelSchedules = {
    geral: { ...empty.channelSchedules.geral, ...(s.channelSchedules?.geral ?? (legacyWasInfantil ? {} : oldSchedule)) },
    infantil: { ...empty.channelSchedules.infantil, ...(s.channelSchedules?.infantil ?? (legacyWasInfantil ? oldSchedule : {})) },
  };
  return {
    ...empty, ...s, telegram, channelSchedules,
    mercadoLivrePending: (s.mercadoLivrePending ?? []).map((item) => ({
      ...item,
      publicationStatus: item.publicationStatus === 'publicando' ? 'publicando' : 'pendente',
    })),
    mercadoLivrePublishedLinks: s.mercadoLivrePublishedLinks ?? [],
    health: { ...empty.health, ...s.health },
  };
}

export function trim(state: State): void {
  // 5 dias × até 67 posts/dia × 2 canais = 670; mantém margem para a deduplicação.
  state.posts = state.posts.slice(-1000);
  state.log = state.log.slice(-200);
  state.mercadoLivrePending = (state.mercadoLivrePending ?? []).slice(-30);
  state.mercadoLivrePublishedLinks = (state.mercadoLivrePublishedLinks ?? []).slice(-200);
  state.queue = state.queue.filter((m) => m.status === 'pendente').concat(state.queue.filter((m) => m.status !== 'pendente').slice(-50));
  const days = Object.keys(state.reports.days).sort();
  for (const d of days.slice(0, Math.max(0, days.length - 120))) delete state.reports.days[d];
}

export async function saveState(path: string, state: State, password: string): Promise<void> {
  trim(state);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(await seal(state, password)));
}

export function log(state: State, level: LogEntry['level'], msg: string, now = new Date()): void {
  const last = state.log[state.log.length - 1];
  if (last && last.msg === msg && last.level === level) {
    last.at = now.toISOString(); // mesma mensagem seguida: atualiza o horário em vez de repetir
  } else {
    state.log.push({ at: now.toISOString(), level, msg });
  }
  const tag = level === 'erro' ? '✖' : level === 'aviso' ? '!' : '·';
  console.log(`${tag} ${msg}`);
}
