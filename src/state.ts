import type { LogEntry, State } from './types.ts';

export function emptyState(now: Date, demo = false): State {
  return {
    version: 1, createdAt: now.toISOString(), lastRunAt: null, demo, nicheNames: {},
    telegram: { offset: 0, ownerId: null, channelId: null, channelTitle: null, infantilChannelId: null, infantilChannelTitle: null, manualTarget: 'geral', botUsername: null },
    paused: { telegram: false, reason: null }, consecutiveFailures: 0,
    catalog: { updatedAt: null, products: [] }, queue: [], posts: [],
    schedule: { nextPostAt: null, day: null, countToday: 0 },
    channelSchedules: { geral: { nextPostAt: null, day: null, countToday: 0 }, infantil: { nextPostAt: null, day: null, countToday: 0 } },
    reports: { updatedAt: null, days: {}, lastSummaryDay: null },
    health: { shopee: null, telegram: null, reports: null }, log: [],
  };
}

export function normalizeState(s: State, now: Date, demo = false): State {
  const empty = emptyState(now, demo);
  return { ...empty, ...s, telegram: { ...empty.telegram, ...s.telegram },
    paused: { ...empty.paused, ...s.paused }, catalog: { ...empty.catalog, ...s.catalog },
    schedule: { ...empty.schedule, ...s.schedule },
    channelSchedules: { geral: { ...empty.channelSchedules.geral, ...(s.channelSchedules?.geral ?? s.schedule) }, infantil: { ...empty.channelSchedules.infantil, ...s.channelSchedules?.infantil } }, reports: { ...empty.reports, ...s.reports },
    health: { ...empty.health, ...s.health } };
}

export function trim(state: State): void {
  state.posts = state.posts.slice(-400);
  state.log = state.log.slice(-200);
  state.queue = state.queue.filter((m) => m.status === 'pendente').concat(state.queue.filter((m) => m.status !== 'pendente').slice(-50));
  const days = Object.keys(state.reports.days).sort();
  for (const d of days.slice(0, Math.max(0, days.length - 120))) delete state.reports.days[d];
}

export function log(state: State, level: LogEntry['level'], msg: string, now = new Date()): void {
  const last = state.log[state.log.length - 1];
  if (last && last.msg === msg && last.level === level) last.at = now.toISOString();
  else state.log.push({ at: now.toISOString(), level, msg });
  const tag = level === 'erro' ? '✖' : level === 'aviso' ? '!' : '·';
  console.log(`${tag} ${msg}`);
}
