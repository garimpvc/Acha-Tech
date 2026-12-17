import { describe, expect, it } from 'vitest';
import { loadD1State, saveD1State, acquireLock, releaseLock } from '../src/worker.ts';
import { emptyState } from '../src/state.ts';

function memoryD1() {
  let sealedJson: string | null = null;
  let lock: { owner: string; expires_at: number } | null = null;

  return {
    db: {
      prepare(sql: string) {
        let values: unknown[] = [];
        return {
          bind(...args: unknown[]) {
            values = args;
            return {
              async first<T>() {
                if (sql.includes('SELECT sealed_json')) {
                  return (sealedJson ? { sealed_json: sealedJson } : null) as T | null;
                }
                return null;
              },
              async all<T>() { return { success: true, results: [] as T[] }; },
              async run() {
                if (sql.includes('INSERT INTO bot_state')) {
                  sealedJson = String(values[0]);
                  return { success: true, meta: { changes: 1 } };
                }
                if (sql.includes('INSERT INTO run_lock')) {
                  const [owner, expiresAt, _updatedAt, now] = values as [string, number, string, number];
                  if (!lock || lock.expires_at < now) {
                    lock = { owner, expires_at: expiresAt };
                    return { success: true, meta: { changes: 1 } };
                  }
                  return { success: true, meta: { changes: 0 } };
                }
                if (sql.includes('DELETE FROM run_lock')) {
                  if (lock?.owner === values[0]) {
                    lock = null;
                    return { success: true, meta: { changes: 1 } };
                  }
                  return { success: true, meta: { changes: 0 } };
                }
                return { success: true, meta: { changes: 0 } };
              },
            };
          },
        };
      },
    },
  };
}

describe('Persistência e trava D1 do Worker', () => {
  it('salva e reabre o estado criptografado sem perder a fila', async () => {
    const { db } = memoryD1();
    const now = new Date('2026-12-16T12:00:00Z');
    const state = emptyState(now);
    state.telegram.channelId = -100123;
    state.queue.push({
      id: 'q1',
      link: 'https://s.shopee.com.br/teste',
      title: 'Produto de teste',
      price: 29.9,
      image: null,
      addedAt: now.toISOString(),
      status: 'pendente',
    });

    await saveD1State(db, state, 'senha-de-teste');
    const restored = await loadD1State(db, 'senha-de-teste', now);

    expect(restored.telegram.channelId).toBe(-100123);
    expect(restored.queue).toHaveLength(1);
    expect(restored.queue[0]).toMatchObject({ id: 'q1', status: 'pendente', price: 29.9 });
  });

  it('impede duas rodadas simultâneas, libera a trava e recupera trava expirada', async () => {
    const { db } = memoryD1();
    const now = Date.UTC(2026, 11, 16, 12, 0, 0);

    expect(await acquireLock(db, 'execucao-1', now)).toBe(true);
    expect(await acquireLock(db, 'execucao-2', now)).toBe(false);

    await releaseLock(db, 'execucao-1');
    expect(await acquireLock(db, 'execucao-2', now)).toBe(true);

    expect(await acquireLock(db, 'execucao-3', now + 16 * 60 * 1000)).toBe(true);
  });
});
