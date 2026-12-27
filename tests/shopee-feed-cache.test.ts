import { describe, expect, it } from 'vitest';
import { commitShopeeFeedBatch, getShopeeFeedItem, type ShopeeFeedCache } from '../src/shopee-feed-cache.ts';
import { planShopeeFeedScan } from '../src/shopee-feed-scan.ts';

const row = (itemid: string, price = '39.99', shopId = '9001') => ({
  columns: JSON.stringify({ itemid, price, sale_price: '22.99', discount_percentage: 43, product_link: `https://shopee.com.br/product/${shopId}/${itemid}` }),
});
const timestamp = '2026-12-22T12:00:00.000Z';
const allowed = new Set(['101', '102', '103', '104', '201']);

describe('commitShopeeFeedBatch', () => {
  it('grava registros e checkpoint correspondentes à fatia lida', () => {
    const plan = planShopeeFeedScan(null, 'feed-A', 2, { pageSize: 1, maxRowsPerRun: 2 });
    const result = commitShopeeFeedBatch(null, plan, [
      { offset: 0, rows: [row('101')] },
      { offset: 1, rows: [row('102')] },
    ], timestamp, allowed);
    expect(Object.keys(result.cache.byItemShopKey).sort()).toEqual(['101:9001', '102:9001']);
    expect(result.cache.byItemShopKey['101:9001'].scannedAt).toBe(timestamp);
    expect(result.checkpoint).toEqual({ feedId: 'feed-A', nextOffset: 2, complete: true, catalogKey: '' });
    expect(result.cache.scannedRows).toBe(2);
    expect(result.cache.acceptedRows).toBe(2);
  });

  it('atualiza uma oferta repetida da mesma loja sem criar outra entrada', () => {
    const plan = planShopeeFeedScan(null, 'feed-A', 2, { pageSize: 1, maxRowsPerRun: 2 });
    const result = commitShopeeFeedBatch(null, plan, [
      { offset: 0, rows: [row('101', '39.99')] },
      { offset: 1, rows: [row('101', '35.99')] },
    ], timestamp, allowed);
    expect(Object.keys(result.cache.byItemShopKey)).toEqual(['101:9001']);
    expect(result.cache.byItemShopKey['101:9001'].price).toBe('35.99');
    expect(result.duplicateItemIds).toBe(1);
  });


  it('mantém o mesmo produto em lojas diferentes como duas ofertas distintas', () => {
    const plan = planShopeeFeedScan(null, 'feed-A', 2, { pageSize: 2, maxRowsPerRun: 2 });
    const result = commitShopeeFeedBatch(null, plan, [{ offset: 0, rows: [row('101', '39.99', '9001'), row('101', '29.99', '9002')] }], timestamp, allowed);
    expect(Object.keys(result.cache.byItemShopKey).sort()).toEqual(['101:9001', '101:9002']);
    expect(getShopeeFeedItem(result.cache, '101', '9001')?.price).toBe('39.99');
    expect(getShopeeFeedItem(result.cache, '101', '9002')?.price).toBe('29.99');
  });

  it('mantém cache anterior e acrescenta nova fatia', () => {
    const firstPlan = planShopeeFeedScan(null, 'feed-A', 4, { pageSize: 2, maxRowsPerRun: 2 });
    const first = commitShopeeFeedBatch(null, firstPlan, [{ offset: 0, rows: [row('101'), row('102')] }], timestamp, allowed);
    const nextPlan = planShopeeFeedScan(first.checkpoint, 'feed-A', 4, { pageSize: 2, maxRowsPerRun: 2 });
    const second = commitShopeeFeedBatch(first.cache, nextPlan, [{ offset: 2, rows: [row('103'), row('104')] }], timestamp, allowed);
    expect(Object.keys(second.cache.byItemShopKey).sort()).toEqual(['101:9001', '102:9001', '103:9001', '104:9001']);
    expect(second.cache.scannedRows).toBe(4);
  });

  it('marca o feed como concluído quando recebe página curta', () => {
    const plan = planShopeeFeedScan(null, 'feed-A', null, { pageSize: 2, maxRowsPerRun: 4 });
    const result = commitShopeeFeedBatch(null, plan, [{ offset: 0, rows: [row('101')] }], timestamp, allowed);
    expect(result.checkpoint).toMatchObject({ nextOffset: 1, complete: true });
    expect(result.cache.scannedRows).toBe(1);
  });

  it('marca o feed como concluído quando a página terminal está vazia', () => {
    const plan = planShopeeFeedScan({ feedId: 'feed-A', nextOffset: 500, complete: false }, 'feed-A', null);
    const result = commitShopeeFeedBatch(null, plan, [{ offset: 500, rows: [] }], timestamp, allowed);
    expect(result.checkpoint).toMatchObject({ nextOffset: 500, complete: true });
    expect(result.cache.scannedRows).toBe(0);
  });

  it('descarta o cache antigo quando muda o feed', () => {
    const old: ShopeeFeedCache = {
      feedId: 'old', updatedAt: timestamp, byItemShopKey: { 'old:1': { itemId: 'old', shopId: '1', price: 1, sale_price: 1, discount_percentage: 0 } },
      scannedRows: 1, acceptedRows: 1, invalidRows: 0, duplicateItemIds: 0,
    };
    const plan = planShopeeFeedScan({ feedId: 'old', nextOffset: 1, complete: false }, 'new', 1, { pageSize: 1, maxRowsPerRun: 1 });
    const result = commitShopeeFeedBatch(old, plan, [{ offset: 0, rows: [row('201')] }], timestamp, allowed);
    expect(Object.keys(result.cache.byItemShopKey)).toEqual(['201:9001']);
  });

  it('não confirma checkpoint se uma página faltar ou estiver fora de ordem', () => {
    const plan = planShopeeFeedScan(null, 'feed-A', 2, { pageSize: 1, maxRowsPerRun: 2 });
    expect(() => commitShopeeFeedBatch(null, plan, [{ offset: 1, rows: [row('102')] }], timestamp, allowed))
      .toThrow('páginas ausentes ou fora de ordem');
    expect(() => commitShopeeFeedBatch(null, plan, [
      { offset: 1, rows: [row('102')] }, { offset: 0, rows: [row('101')] },
    ], timestamp, allowed)).toThrow('páginas ausentes ou fora de ordem');
  });

  it('não armazena itens fora do catálogo aprovado', () => {
    const plan = planShopeeFeedScan(null, 'feed-A', 2, { pageSize: 2, maxRowsPerRun: 2 });
    const result = commitShopeeFeedBatch(null, plan, [{ offset: 0, rows: [row('101'), row('999')] }], timestamp, allowed);
    expect(Object.keys(result.cache.byItemShopKey)).toEqual(['101:9001']);
    expect(result.cache.scannedRows).toBe(2);
    expect(result.cache.acceptedRows).toBe(1);
  });

  it('contabiliza e ignora linhas inválidas sem perder as válidas', () => {
    const plan = planShopeeFeedScan(null, 'feed-A', 2, { pageSize: 2, maxRowsPerRun: 2 });
    const result = commitShopeeFeedBatch(null, plan, [{
      offset: 0, rows: [row('101'), { columns: '{inválido' }],
    }], timestamp, allowed);
    expect(result.acceptedRows).toBe(1);
    expect(result.invalidRows).toBe(1);
    expect(result.cache.byItemShopKey['101:9001']).toBeDefined();
  });

  it('consulta somente pela combinação exata de itemId e shopId', () => {
    const plan = planShopeeFeedScan(null, 'feed-A', 1);
    const result = commitShopeeFeedBatch(null, plan, [{ offset: 0, rows: [row('101')] }], timestamp, allowed);
    expect(getShopeeFeedItem(result.cache, '101', '9001')?.itemId).toBe('101');
    expect(getShopeeFeedItem(result.cache, '101', '9999')).toBeNull();
    expect(getShopeeFeedItem(result.cache, '0101', '9001')).toBeNull();
    expect(getShopeeFeedItem(null, '101', '9001')).toBeNull();
  });

  it('rejeita data inválida antes de produzir cache/checkpoint', () => {
    const plan = planShopeeFeedScan(null, 'feed-A', 1);
    expect(() => commitShopeeFeedBatch(null, plan, [{ offset: 0, rows: [row('101')] }], 'invalid', allowed))
      .toThrow('updatedAt inválido');
  });
});
