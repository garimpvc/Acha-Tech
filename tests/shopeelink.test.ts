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
});
