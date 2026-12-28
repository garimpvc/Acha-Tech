import { describe, expect, it } from 'vitest';
import { extractShopeeShopId, makeShopeeCatalogKey, parseShopeeFeedRow, planShopeeFeedScan } from '../src/shopee-feed-scan.ts';

describe('planShopeeFeedScan', () => {
  it('inicia um feed novo no offset zero em fatias limitadas', () => {
    expect(planShopeeFeedScan(null, 'feed-A', 12_000)).toEqual({
      feedId: 'feed-A',
      offsets: [0, 500, 1_000, 1_500, 2_000, 2_500, 3_000, 3_500, 4_000, 4_500],
      nextOffset: 5_000,
      complete: false,
      reset: true,
      catalogKey: '',
      pageSize: 500,
      totalRows: 12_000,
    });
  });

  it('continua do último offset confirmado', () => {
    const result = planShopeeFeedScan({ feedId: 'feed-A', nextOffset: 5_000, complete: false }, 'feed-A', 12_000);
    expect(result.offsets[0]).toBe(5_000);
    expect(result.nextOffset).toBe(10_000);
    expect(result.complete).toBe(false);
    expect(result.reset).toBe(false);
  });

  it('encerra sem ultrapassar o total de linhas conhecido', () => {
    const result = planShopeeFeedScan({ feedId: 'feed-A', nextOffset: 10_000, complete: false }, 'feed-A', 12_000);
    expect(result.offsets).toEqual([10_000, 10_500, 11_000, 11_500]);
    expect(result.nextOffset).toBe(12_000);
    expect(result.complete).toBe(true);
  });

  it('planeja páginas limitadas quando o total do feed é desconhecido', () => {
    const result = planShopeeFeedScan(null, 'feed-A', null, { maxRowsPerRun: 5_000 });
    expect(result.offsets).toHaveLength(10);
    expect(result.offsets[0]).toBe(0);
    expect(result.offsets[9]).toBe(4_500);
    expect(result.nextOffset).toBe(5_000);
    expect(result.complete).toBe(false);
  });

  it('reinicia quando a seleção de produtos do catálogo muda', () => {
    const previous = { feedId: 'feed-A', nextOffset: 5_000, complete: false, catalogKey: '101,102' };
    const result = planShopeeFeedScan(previous, 'feed-A', 12_000, { catalogKey: '101,103' });
    expect(result.offsets[0]).toBe(0);
    expect(result.reset).toBe(true);
    expect(result.catalogKey).toBe('101,103');
  });

  it('reinicia quando o identificador do feed muda', () => {
    const result = planShopeeFeedScan({ feedId: 'feed-antigo', nextOffset: 8_000, complete: false }, 'feed-novo', 9_000);
    expect(result.offsets[0]).toBe(0);
    expect(result.reset).toBe(true);
  });

  it('reinicia uma varredura concluída para a próxima atualização', () => {
    const result = planShopeeFeedScan({ feedId: 'feed-A', nextOffset: 12_000, complete: true }, 'feed-A', 12_000);
    expect(result.offsets[0]).toBe(0);
    expect(result.reset).toBe(true);
  });

  it('permite feed vazio quando o total é conhecido como zero', () => {
    const result = planShopeeFeedScan(null, 'feed-vazio', 0);
    expect(result.offsets).toEqual([]);
    expect(result.complete).toBe(true);
  });

  it('rejeita parâmetros inválidos', () => {
    expect(() => planShopeeFeedScan(null, '', 100)).toThrow('feedId obrigatório');
    expect(() => planShopeeFeedScan(null, 'feed-A', -1)).toThrow('totalRows inválido');
    expect(() => planShopeeFeedScan(null, 'feed-A', 100, { pageSize: 0 })).toThrow('pageSize inválido');
  });
});

describe('makeShopeeCatalogKey', () => {
  it('gera chave estável, ordenada e sem IDs duplicados', () => {
    expect(makeShopeeCatalogKey(['2', '1', '2'])).toBe('1,2');
  });

  it('detecta mudança de vendedor mesmo quando o itemId permanece igual', () => {
    expect(makeShopeeCatalogKey(['101:9001'])).not.toBe(makeShopeeCatalogKey(['101:9002']));
  });
});

describe('parseShopeeFeedRow', () => {
  it('extrai os campos oficiais sem recalcular preço ou desconto', () => {
    expect(parseShopeeFeedRow({ columns: JSON.stringify({
      itemid: 46806113236, price: '39.99', sale_price: '22.99',
      discount_percentage: '43', model_ids: '[]', product_link: 'https://shopee.com.br/product/313968882/46806113236',
    }) })).toEqual({
      itemId: '46806113236', price: '39.99', sale_price: '22.99',
      discount_percentage: '43', model_ids: '[]', model_names: undefined, shopId: '313968882', shop_name: undefined, product_link: 'https://shopee.com.br/product/313968882/46806113236',
    });
  });

  it('reconhece a URL canônica com slug e IDs no formato -i.loja.item', () => {
    const row = parseShopeeFeedRow({ columns: JSON.stringify({
      itemid: '46806113236', price: '39.99', sale_price: '22.99', discount_percentage: 43,
      product_link: 'https://shopee.com.br/produto-de-teste-i.313968882.46806113236',
    }) });
    expect(row).toMatchObject({ itemId: '46806113236', shopId: '313968882' });
  });

  it('reconhece IDs de loja e item em parâmetros da URL oficial', () => {
    expect(extractShopeeShopId('https://shopee.com.br/product?shopid=313968882&itemid=46806113236')).toBe('313968882');
  });

  it('rejeita linha quando o itemId do Feed diverge do item codificado no link', () => {
    const row = parseShopeeFeedRow({ columns: JSON.stringify({
      itemid: '999', price: '39.99', sale_price: '22.99', discount_percentage: 43,
      product_link: 'https://shopee.com.br/produto-de-teste-i.313968882.46806113236',
    }) });
    expect(row).toBeNull();
  });

  it('não extrai loja de URL externa ou não segura', () => {
    expect(extractShopeeShopId('http://shopee.com.br/product/123/456')).toBeNull();
    expect(extractShopeeShopId('https://example.com/product/123/456')).toBeNull();
  });

  it('aceita variações de nome do identificador', () => {
    expect(parseShopeeFeedRow({ columns: '{"item_id":"123","price":"10"}' })?.itemId).toBe('123');
  });

  it('ignora JSON inválido, linhas vazias e itens sem ID', () => {
    expect(parseShopeeFeedRow({ columns: '' })).toBeNull();
    expect(parseShopeeFeedRow({ columns: '{bad json' })).toBeNull();
    expect(parseShopeeFeedRow({ columns: '{"price":"10"}' })).toBeNull();
  });
});
