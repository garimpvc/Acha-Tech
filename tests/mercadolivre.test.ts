import { describe, expect, it, vi } from 'vitest';
import { MercadoLivreClient, normalizeMercadoLivreItem } from '../src/mercadolivre.ts';

const sample = {
  id: 'MLB1234567890',
  title: 'Organizador de gaveta',
  price: 79.9,
  original_price: 99.9,
  currency_id: 'BRL',
  permalink: 'https://www.mercadolivre.com.br/organizador/p/MLB123456',
  thumbnail: 'https://http2.mlstatic.com/D_NQ_NP_123.webp',
  seller: { id: 123, nickname: 'loja-teste' },
  sold_quantity: 120,
  condition: 'new',
  shipping: { free_shipping: true },
};

describe('Mercado Livre discovery client', () => {
  it('normaliza anúncio e calcula desconto somente com preço original retornado pela API', () => {
    const item = normalizeMercadoLivreItem(sample);
    expect(item).not.toBeNull();
    expect(item?.discountPercent).toBe(20);
    expect(item?.sellerName).toBe('loja-teste');
    expect(item?.soldQuantity).toBe(120);
  });

  it('não inventa desconto, avaliação ou comissão quando os dados não existem', () => {
    const item = normalizeMercadoLivreItem({
      ...sample,
      original_price: null,
      sold_quantity: undefined,
    });
    expect(item?.originalPrice).toBeNull();
    expect(item?.discountPercent).toBeNull();
    expect(item?.soldQuantity).toBeNull();
    expect(item).not.toHaveProperty('commissionRate');
  });

  it('descarta links que não sejam do domínio oficial do Mercado Livre Brasil', () => {
    expect(normalizeMercadoLivreItem({
      ...sample,
      permalink: 'https://site-falso.example/produto',
    })).toBeNull();
  });

  it('consulta a API oficial com token, palavra-chave e limite limitado a 50', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ results: [sample] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }));
    const client = new MercadoLivreClient('token-de-teste', fetcher);

    const items = await client.searchItems({ query: 'organizador', limit: 500 });

    expect(items).toHaveLength(1);
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('/sites/MLB/search?q=organizador');
    expect(url).toContain('limit=50');
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer token-de-teste');
  });

  it('explica quando o Mercado Livre recusa o token', async () => {
    const fetcher = vi.fn(async () => new Response('unauthorized', { status: 401 }));
    const client = new MercadoLivreClient('token-invalido', fetcher);
    await expect(client.searchItems({ query: 'organizador' }))
      .rejects.toThrow('Mercado Livre recusou o acesso à API');
  });

  it('não executa pesquisa sem palavra-chave', async () => {
    const fetcher = vi.fn();
    const client = new MercadoLivreClient('token-de-teste', fetcher);
    await expect(client.searchItems({ query: '   ' }))
      .rejects.toThrow('Informe uma palavra-chave');
    expect(fetcher).not.toHaveBeenCalled();
  });
});
