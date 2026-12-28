import { describe, expect, it } from 'vitest';
import { enrichShopee, originalPriceFromShopeeHtml } from '../src/shopeelink.ts';

describe('Leitura do preço anterior na página oficial Shopee', () => {
  it('extrai preço em reais do JSON incorporado', () => {
    const html = '<script>window.__INITIAL_STATE__ = {"price_before_discount":149.90};</script>';
    expect(originalPriceFromShopeeHtml(html, 99.90, 33)).toBe(149.90);
  });

  it('converte preço serializado em unidades de 1e-5', () => {
    const html = '<script>window.__INITIAL_STATE__ = {"priceBeforeDiscount":14990000};</script>';
    expect(originalPriceFromShopeeHtml(html, 99.90, 33)).toBe(149.90);
  });

  it('extrai preço anterior quando a Shopee o serializa em objeto single_value', () => {
    const html = '<script>{"price_before_discount":{"single_value":69999000}}</script>';
    expect(originalPriceFromShopeeHtml(html, 519.90, 26)).toBe(699.99);
  });

  it('não aceita preço anterior cuja matemática não corresponde ao percentual da API', () => {
    const html = '<script>{"original_price":179.90}</script>';
    expect(originalPriceFromShopeeHtml(html, 99.90, 33)).toBeNull();
  });

  it('usa a URL final, o HTML e o preço atual/percentual fornecidos pela API', async () => {
    const html = [
      '<meta property="og:title" content="Produto de teste | Shopee Brasil">',
      '<meta property="og:image" content="https://cdn.example/image.jpg">',
      '<script>window.__INITIAL_STATE__ = {"item_id":456,"price_before_discount":149.90};</script>',
    ].join('');
    const fetcher = async () => new Response(html, { status: 200 });
    const result = await enrichShopee(
      'https://shopee.com.br/produto-de-teste-i.123.456',
      fetcher,
      99.90,
      33,
    );
    expect(result).toMatchObject({
      title: 'Produto de teste',
      image: 'https://cdn.example/image.jpg',
      originalPrice: 149.90,
      itemId: '456',
      pageStatus: 200,
      pageError: null,
    });
  });

  it('não inventa preço anterior quando a página não entrega HTML utilizável', async () => {
    const fetcher = async () => new Response('blocked', { status: 403 });
    const result = await enrichShopee(
      'https://shopee.com.br/produto-de-teste-i.123.456',
      fetcher,
      99.90,
      33,
    );
    expect(result.originalPrice).toBeNull();
    expect(result.itemId).toBe('456');
    expect(result.pageStatus).toBe(403);
    expect(result.pageError).toBe('HTTP 403');
  });

  it('consulta o endpoint JSON oficial quando a página é uma shell sem preço', async () => {
    const responses = [
      new Response('<html><head><meta property="og:title" content="Produto Shopee"></head><body>app shell</body></html>', { status: 200 }),
      new Response(JSON.stringify({
        data: {
          item: { item_id: 456, shop_id: 123, price: 51990000, price_before_discount: 69999000 },
          product_price: { price: { single_value: 51990000 }, price_before_discount: { single_value: 69999000 }, discount: 26 },
        },
      }), { status: 200 }),
    ];
    const requested: string[] = [];
    const fetcher = async (input: RequestInfo | URL) => {
      requested.push(String(input));
      const response = responses.shift();
      if (!response) throw new Error('unexpected request');
      return response;
    };
    const result = await enrichShopee(
      'https://shopee.com.br/produto-de-teste-i.123.456',
      fetcher,
      519.90,
      26,
    );
    expect(requested).toHaveLength(2);
    expect(requested[1]).toContain('/api/v4/pdp/get_pc?shop_id=123&item_id=456');
    expect(result.originalPrice).toBe(699.99);
    expect(result.detailApiStatus).toBe(200);
    expect(result.detailApiError).toBeNull();
  });
});
