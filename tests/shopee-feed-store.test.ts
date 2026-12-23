import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { emptyState, loadState, saveShopeeFeedSnapshot } from '../src/store.ts';
import { planShopeeFeedScan } from '../src/shopee-feed-scan.ts';
import { commitShopeeFeedBatch, getShopeeFeedItem } from '../src/shopee-feed-cache.ts';
import { verifyShopeeFeedPrices } from '../src/shopee-feed-pricing.ts';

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
    const path = tempFile(), password = 'test-only-password';
    const now = new Date('2026-12-22T12:00:00.000Z'), state = emptyState(now);
    const cache = {
      feedId: 'feed-A', updatedAt: now.toISOString(),
      byItemShopKey: { '123:9001': { itemId: '123', shopId: '9001', price: 100, sale_price: 75, discount_percentage: 25 } },
      scannedRows: 500, acceptedRows: 500, invalidRows: 0, duplicateItemIds: 0,
    };
    const checkpoint = { feedId: 'feed-A', nextOffset: 500, complete: false };
    const next = await saveShopeeFeedSnapshot(path, state, cache, checkpoint, now.toISOString(), password);
    const loaded = await loadState(path, password, now);
    expect(next.shopeeFeed.cache).toEqual(cache);
    expect(next.shopeeFeed.checkpoint).toEqual(checkpoint);
    expect(loaded.shopeeFeed).toEqual({ cache, checkpoint, savedAt: now.toISOString() });
    expect(JSON.parse(readFileSync(path, 'utf8'))).toMatchObject({ v: 1, kdf: 'PBKDF2-SHA256' });
  });

  it('persists a real feed-batch result, restores it, and verifies the same item without publishing', async () => {
    const path = tempFile(), password = 'test-only-password';
    const now = new Date('2026-12-22T12:00:00.000Z'), state = emptyState(now);
    const itemId = '46806113236';
    const plan = planShopeeFeedScan(null, 'feed-A', null, { maxRowsPerRun: 500, catalogKey: itemId });
    const committed = commitShopeeFeedBatch(null, plan, [{
      offset: 0,
      rows: [{ columns: JSON.stringify({
        itemid: itemId, price: '100.00', sale_price: '75.00',
        discount_percentage: 25, model_ids: '', model_names: '', product_link: `https://shopee.com.br/product/9001/${itemId}`,
      }) }],
    }], now.toISOString(), new Set([itemId]));
    await saveShopeeFeedSnapshot(path, state, committed.cache, committed.checkpoint, now.toISOString(), password);
    const restored = await loadState(path, password, now);
    const cached = getShopeeFeedItem(restored.shopeeFeed.cache, itemId, '9001');
    expect(cached?.sale_price).toBe('75.00');
    expect(restored.shopeeFeed.checkpoint?.complete).toBe(true);
    const verified = verifyShopeeFeedPrices(cached!, {
      priceMin: '75.00', priceMax: '75.00', priceDiscountRate: 25,
    });
    expect(verified).toMatchObject({ currentPrice: 75, originalPrice: 100, discount: 25, verified: true });
    expect(restored.posts).toEqual([]);
    expect(state.shopeeFeed.cache).toBeNull();
  });

  it('loads old encrypted states without feed data using an empty snapshot', async () => {
    const path = tempFile(), password = 'test-only-password';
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
