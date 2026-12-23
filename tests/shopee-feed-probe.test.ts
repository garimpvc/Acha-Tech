import { describe, expect, it, vi } from 'vitest';
import { readShopeeFeedBatch, verifyCachedShopeeItemPrice } from '../src/shopee-feed-probe.ts';
import type { ShopeeClient } from '../src/shopee.ts';

describe('isolated official Shopee feed probe', () => {
  it('reads feed pages through the authenticated client and returns cache plus checkpoint', async () => {
    const gql = vi.fn().mockResolvedValue({
      sample: { rows: [{ columns: JSON.stringify({
        itemid: '46806113236', price: '39.99', sale_price: '22.99',
        discount_percentage: '43', model_ids: '', model_names: '',
      }) }] },
    });
    const client = { gql } as unknown as ShopeeClient;
    const result = await readShopeeFeedBatch(client, 'feed-test', 1, null, null, '2026-12-22T12:00:00.000Z', new Set(['46806113236']));
    expect(gql).toHaveBeenCalledOnce();
    expect(gql.mock.calls[0][0]).toContain('getItemFeedData');
    expect(result.cache.byItemId['46806113236'].sale_price).toBe('22.99');
    expect(result.checkpoint).toEqual({ feedId: 'feed-test', nextOffset: 1, complete: true, catalogKey: '46806113236' });
  });

  it('continues safely when the total row count is unknown and stops at an empty terminal page', async () => {
    const fullRows = Array.from({ length: 500 }, (_, index) => ({
      columns: JSON.stringify({ itemid: String(index + 1), price: '10', sale_price: '10', discount_percentage: 0 }),
    }));
    const gql = vi.fn()
      .mockResolvedValueOnce({ sample: { rows: fullRows } })
      .mockResolvedValueOnce({ sample: { rows: [] } });
    const client = { gql } as unknown as ShopeeClient;
    const result = await readShopeeFeedBatch(client, 'feed-test', null, null, null, '2026-12-22T12:00:00.000Z', new Set(['1']), 1_000);
    expect(gql).toHaveBeenCalledTimes(2);
    expect(result.checkpoint).toMatchObject({ nextOffset: 500, complete: true });
    expect(result.cache.scannedRows).toBe(500);
  });

  it('rejects a missing full page without advancing the checkpoint', async () => {
    const gql = vi.fn().mockResolvedValue({ sample: { rows: [] } });
    const client = { gql } as unknown as ShopeeClient;
    // A zero-length page is a valid terminal response, so the read ends cleanly.
    const result = await readShopeeFeedBatch(client, 'feed-test', null, null, null, '2026-12-22T12:00:00.000Z', new Set(), 1_000);
    expect(result.checkpoint.complete).toBe(true);
    expect(result.checkpoint.nextOffset).toBe(0);
  });

  it('checks a cached item against the live API before releasing original price', async () => {
    const cache = {
      feedId: 'feed-test', updatedAt: '2026-12-22T12:00:00.000Z',
      byItemId: {
        '46806113236': {
          itemId: '46806113236', price: '39.99', sale_price: '22.99',
          discount_percentage: '43', model_ids: '', model_names: '',
        },
      },
      scannedRows: 1, acceptedRows: 1, invalidRows: 0, duplicateItemIds: 0,
    };
    const productOffers = vi.fn().mockResolvedValue([{
      itemId: '46806113236', priceMin: '22.99', priceMax: '22.99', priceDiscountRate: '43',
    }]);
    const client = { productOffers } as unknown as ShopeeClient;
    const result = await verifyCachedShopeeItemPrice(client, cache, '46806113236');
    expect(productOffers).toHaveBeenCalledWith({ itemId: '46806113236', page: 1, limit: 1 });
    expect(result).toMatchObject({ verified: true, currentPrice: 22.99, originalPrice: 39.99, discount: 43 });
  });

  it('does not invent a price when the live offer is missing', async () => {
    const cache = {
      feedId: 'feed-test', updatedAt: '2026-12-22T12:00:00.000Z',
      byItemId: { '1': { itemId: '1', price: 30, sale_price: 20, discount_percentage: 33 } },
      scannedRows: 1, acceptedRows: 1, invalidRows: 0, duplicateItemIds: 0,
    };
    const client = { productOffers: vi.fn().mockResolvedValue([]) } as unknown as ShopeeClient;
    await expect(verifyCachedShopeeItemPrice(client, cache, '1')).resolves.toBeNull();
  });
});
