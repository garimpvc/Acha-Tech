import { describe, expect, it } from 'vitest';
import { commitShopeeFeedBatch } from '../src/shopee-feed-cache.ts';
import { planShopeeFeedScan } from '../src/shopee-feed-scan.ts';

const row = (itemid: string) => ({
  columns: JSON.stringify({
    itemid,
    price: '100',
    sale_price: '80',
    discount_percentage: 20,
    product_link: `https://shopee.com.br/product/456/${itemid}`,
  }),
});

describe('integridade da conclusão da varredura do Feed Shopee', () => {
  it('não marca como completa uma leitura curta antes do total informado', () => {
    const plan = planShopeeFeedScan(null, 'feed-A', 1000, {
      pageSize: 500,
      maxRowsPerRun: 1000,
      catalogKey: '123:456',
    });

    expect(() => commitShopeeFeedBatch(
      null,
      plan,
      [{ offset: 0, rows: Array.from({ length: 200 }, (_, i) => row(String(i + 1))) }],
      '2026-12-25T12:00:00.000Z',
      new Set(Array.from({ length: 200 }, (_, i) => String(i + 1))),
    )).toThrow('página curta antes do total informado; checkpoint não confirmado');
  });

  it('aceita fim antecipado quando o total de registros é desconhecido', () => {
    const plan = planShopeeFeedScan(null, 'feed-A', null, {
      pageSize: 500,
      maxRowsPerRun: 1000,
      catalogKey: '123:456',
    });
    const result = commitShopeeFeedBatch(
      null,
      plan,
      [{ offset: 0, rows: [row('123')] }],
      '2026-12-25T12:00:00.000Z',
      new Set(['123']),
    );

    expect(result.checkpoint).toMatchObject({
      nextOffset: 1,
      complete: true,
      feedId: 'feed-A',
    });
  });

  it('conclui quando todas as páginas previstas alcançam o total informado', () => {
    const plan = planShopeeFeedScan(null, 'feed-A', 500, {
      pageSize: 500,
      maxRowsPerRun: 500,
      catalogKey: '123:456',
    });
    const result = commitShopeeFeedBatch(
      null,
      plan,
      [{ offset: 0, rows: Array.from({ length: 500 }, (_, i) => row(String(i + 1))) }],
      '2026-12-25T12:00:00.000Z',
      new Set(['123']),
    );

    expect(result.checkpoint.complete).toBe(true);
    expect(result.checkpoint.nextOffset).toBe(500);
  });
});
