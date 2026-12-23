import { describe, expect, it } from 'vitest';
import { readShopeeFeedBatch } from '../src/shopee-feed-reader.ts';
import type { ShopeeClient } from '../src/shopee.ts';

describe('readShopeeFeedBatch', () => {
  it('persiste e reutiliza a chave seller-aware para continuar o checkpoint', async () => {
    const queries: string[] = [];
    const page = Array.from({ length: 500 }, () => ({
      columns: JSON.stringify({
        itemid: '123',
        price: '39.99',
        sale_price: '29.99',
        discount_percentage: 25,
        product_link: 'https://shopee.com.br/product/456/123',
      }),
    }));
    const fakeClient = {
      gql: async (query: string) => {
        queries.push(query);
        return { sample: { rows: queries.length === 1 ? page : [] } };
      },
    } as unknown as ShopeeClient;
    const catalogKey = '123:456';
    const allowedItemIds = new Set(['123']);

    const first = await readShopeeFeedBatch(
      fakeClient, 'feed-A', null, null, null,
      '2026-12-23T18:00:00.000Z', allowedItemIds, 500, catalogKey,
    );

    expect(first.checkpoint).toMatchObject({
      feedId: 'feed-A',
      nextOffset: 500,
      complete: false,
      catalogKey,
    });

    const second = await readShopeeFeedBatch(
      fakeClient, 'feed-A', null, first.checkpoint, first.cache,
      '2026-12-23T18:01:00.000Z', allowedItemIds, 500, catalogKey,
    );

    expect(queries).toHaveLength(2);
    expect(queries[0]).toContain('offset: 0');
    expect(queries[1]).toContain('offset: 500');
    expect(second.checkpoint).toMatchObject({ nextOffset: 500, complete: true, catalogKey });
  });
});
