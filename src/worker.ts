import { runOnce } from './run.ts';
import { seal, open, type Sealed } from './crypto.ts';
import { emptyState, normalizeState, trim } from './state.ts';
import type { Config, Env, State } from './types.ts';
import configJson from '../config/acha-tech.json' with { type: 'json' };

interface D1Result<T = unknown> { results?: T[]; success: boolean; meta?: { changes?: number }; }
interface D1Database {
  prepare(sql: string): { bind(...values: unknown[]): { first<T>(): Promise<T | null>; run(): Promise<D1Result>; all<T>(): Promise<D1Result<T>> } };
}
interface EnvBindings {
  DB: D1Database;
  DASHBOARD_PASSWORD: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_OWNER_ID?: string;
  SHOPEE_APP_ID?: string;
  SHOPEE_SECRET?: string;
  ANTHROPIC_API_KEY?: string;
  ENABLE_AUTOMATION?: string;
  DRY_RUN?: string;
}
interface ExecutionContext { waitUntil(promise: Promise<unknown>): void; }
interface ScheduledController { cron: string; scheduledTime: number; }

const config = configJson as Config;
const LOCK_MS = 15 * 60 * 1000;

export async function loadD1State(db: D1Database, password: string, now: Date): Promise<State> {
  const row = await db.prepare("SELECT sealed_json FROM bot_state WHERE id = 'main'").bind().first<{sealed_json:string}>();
  if (!row) return emptyState(now);
  const decoded = await open<State>(JSON.parse(row.sealed_json) as Sealed, password);
  return normalizeState(decoded, now, false);
}

export async function saveD1State(db: D1Database, state: State, password: string): Promise<void> {
  trim(state);
  const sealed = await seal(state, password);
  await db.prepare("INSERT INTO bot_state (id, sealed_json, revision, updated_at) VALUES ('main', ?, 1, ?) ON CONFLICT(id) DO UPDATE SET sealed_json = excluded.sealed_json, revision = bot_state.revision + 1, updated_at = excluded.updated_at")
    .bind(JSON.stringify(sealed), new Date().toISOString()).run();
}

export async function acquireLock(db: D1Database, owner: string, now: number): Promise<boolean> {
  const result = await db.prepare("INSERT INTO run_lock (id, owner, expires_at, updated_at) VALUES ('scheduler', ?, ?, ?) ON CONFLICT(id) DO UPDATE SET owner = excluded.owner, expires_at = excluded.expires_at, updated_at = excluded.updated_at WHERE run_lock.expires_at < ?")
    .bind(owner, now + LOCK_MS, new Date(now).toISOString(), now).run();
  return (result.meta?.changes ?? 0) > 0;
}

export async function releaseLock(db: D1Database, owner: string): Promise<void> {
  await db.prepare("DELETE FROM run_lock WHERE id = 'scheduler' AND owner = ?").bind(owner).run();
}

async function execute(env: EnvBindings): Promise<void> {
  if (env.ENABLE_AUTOMATION !== 'true') {
    console.log('Cloudflare configurado em modo protegido: ENABLE_AUTOMATION não está true; nenhuma chamada externa ou publicação foi feita.');
    return;
  }
  if (!env.DASHBOARD_PASSWORD) throw new Error('Configure o secret DASHBOARD_PASSWORD.');
  const now = Date.now();
  const owner = crypto.randomUUID();
  if (!(await acquireLock(env.DB, owner, now))) {
    console.log('Execução ignorada: outra rodada ainda está ativa.');
    return;
  }
  try {
    const botEnv: Env = {
      dashboardPassword: env.DASHBOARD_PASSWORD,
      telegramToken: env.TELEGRAM_BOT_TOKEN ?? null,
      telegramOwnerId: env.TELEGRAM_OWNER_ID && /^-?\d+$/.test(env.TELEGRAM_OWNER_ID) ? Number(env.TELEGRAM_OWNER_ID) : null,
      shopeeAppId: env.SHOPEE_APP_ID ?? null,
      shopeeSecret: env.SHOPEE_SECRET ?? null,
      anthropicKey: env.ANTHROPIC_API_KEY ?? null,
      demo: false,
    };
    const dryRun = env.DRY_RUN === 'true';
    const state = await runOnce({
      config, env: botEnv, dryRun,
      loadState: (password, at) => loadD1State(env.DB, password, at),
      saveState: (next, password) => saveD1State(env.DB, next, password),
    });
    console.log(`${dryRun ? 'DRY_RUN concluído (sem Telegram/publicações)' : 'Rodada Cloudflare concluída'}. Catálogo: ${state.catalog.products.length}; posts registrados: ${state.posts.length}`);
  } finally {
    await releaseLock(env.DB, owner);
  }
}

export default {
  async fetch(_request: Request, env: EnvBindings): Promise<Response> {
    const configured = Boolean(env.DB && env.DASHBOARD_PASSWORD);
    return Response.json({ service: 'Garimpei pra Você', status: configured ? 'ready' : 'missing_configuration', automationEnabled: env.ENABLE_AUTOMATION === 'true', dryRun: env.DRY_RUN === 'true', postingPerformed: false });
  },
  async scheduled(_controller: ScheduledController, env: EnvBindings, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(execute(env));
  },
};
