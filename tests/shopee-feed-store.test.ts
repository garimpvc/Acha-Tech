import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { emptyState, loadState, saveShopeeFeedSnapshot } from '../src/store.ts';

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function tempFile() {
  const folder = mkdtempSync(join(tmpdir(), 'shopee-state-'));
  folders.push(folder);
  return join(folder, 'state.enc.json');
}

describe('encrypted Shopee feed state persistence', () => {
  it('round-trips cache and checkpoint together through the encrypted store', async () => {
    const path = tempFile();
    const password = 'test-only-password';
    const now = new Date('2026-12-22T12:00:00.000Z');
    const state = emptyState(now);
    const cache = {
      feedId: 'feed-A',
      updatedAt: now.toISOString(),
      byItemId: { '123': { itemId: '123', price: 100, sale_price: 75, discount_percentage: 25 } },
      scannedRows: 500,
      acceptedRows: 500,
      invalidRows: 0,
      duplicateItemIds: 0,
    };
    const checkpoint = { feedId: 'feed-A', nextOffset: 500, complete: false };

    const next = await saveShopeeFeedSnapshot(path, state, cache, checkpoint, now.toISOString(), password);
    const loaded = await loadState(path, password, now);

    expect(next.shopeeFeed.cache).toEqual(cache);
    expect(next.shopeeFeed.checkpoint).toEqual(checkpoint);
    expect(loaded.shopeeFeed).toEqual({ cache, checkpoint, savedAt: now.toISOString() });
    expect(JSON.parse(readFileSync(path, 'utf8'))).toMatchObject({ v: 1, kdf: 'PBKDF2-SHA256' });
  });

  it('loads old encrypted states without feed data using an empty snapshot', async () => {
    const path = tempFile();
    const password = 'test-only-password';
    const now = new Date('2026-12-22T12:00:00.000Z');
    const legacy = emptyState(now) as Record<string, unknown>;
    delete legacy.shopeeFeed;

    const { seal } = await import('../src/crypto.ts');
    const { writeFileSync } = await import('node:fs');
    writeFileSync(path, JSON.stringify(await seal(legacy, password)));

    const loaded = await loadState(path, password, now);
    expect(loaded.shopeeFeed).toEqual({ cache: null, checkpoint: null, savedAt: null });
  });
});
