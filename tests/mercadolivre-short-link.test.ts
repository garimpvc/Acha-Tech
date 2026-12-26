import { describe, expect, it } from 'vitest';
import { resolveMercadoLivreAffiliateShortLink } from '../src/mercadolivre-short-link.ts';

describe('resolvedor de link curto do Mercado Livre', () => {
  it('mantém o link de afiliado original e separa o destino do produto', async () => {
    const fetcher = async (url: string, init?: RequestInit) => {
      expect(init?.redirect).toBe('manual');
      expect(init?.headers).toBeUndefined();
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      if (url === 'https://meli.la/2VdgeQr') {
        return new Response(null, { status: 302, headers: { location: 'https://www.mercadolivre.com.br/patinete-infantil/p/MLB123456' } });
      }
      return new Response(null, { status: 200 });
    };

    const result = await resolveMercadoLivreAffiliateShortLink('https://meli.la/2VdgeQr', fetcher);

    expect(result.affiliateUrl).toBe('https://meli.la/2VdgeQr');
    expect(result.productUrl).toBe('https://www.mercadolivre.com.br/patinete-infantil/p/MLB123456');
  });

  it('aceita link completo de afiliado e usa o MLB sem acessar o encurtador', async () => {
    const affiliateUrl = 'https://produto.mercadolivre.com.br/MLB-4250134760-relogio-infantil-_JM?matt_tool=12345678&matt_word=garimpei';
    let called = false;
    const result = await resolveMercadoLivreAffiliateShortLink(affiliateUrl, async () => {
      called = true;
      throw new Error('Não deveria consultar o redirecionador');
    });
    expect(result.affiliateUrl).toBe(affiliateUrl);
    expect(result.productUrl).toBe(affiliateUrl);
    expect(called).toBe(false);
  });

  it('aceita link completo com MLB no parâmetro wid e preserva os parâmetros de afiliado', async () => {
    const affiliateUrl = 'https://www.mercadolivre.com.br/up/MLBU123456?matt_tool=12345678&pdp_filters=item_id%3AMLB7859721674&wid=MLB7859721674';
    const result = await resolveMercadoLivreAffiliateShortLink(affiliateUrl, async () => {
      throw new Error('Não deveria consultar o redirecionador');
    });
    expect(result.affiliateUrl).toBe(affiliateUrl);
    expect(result.productUrl).toBe(affiliateUrl);
  });

  it('rejeita links que não sejam do domínio meli.la sem fazer requisição', async () => {
    let called = false;
    const fetcher = async () => {
      called = true;
      return new Response(null, { status: 200 });
    };
    await expect(resolveMercadoLivreAffiliateShortLink('https://example.com/x', fetcher))
      .rejects.toThrow('Por segurança, use um link HTTPS oficial do Mercado Livre.');
    expect(called).toBe(false);
  });

  it('rejeita porta não padrão no link curto antes de fazer requisição', async () => {
    let called = false;
    const fetcher = async () => {
      called = true;
      return new Response(null, { status: 200 });
    };
    await expect(resolveMercadoLivreAffiliateShortLink('https://meli.la:8443/abc', fetcher))
      .rejects.toThrow('Por segurança, use um link HTTPS oficial do Mercado Livre.');
    expect(called).toBe(false);
  });

  it('bloqueia destino externo antes de acessá-lo', async () => {
    const visited: string[] = [];
    const fetcher = async (url: string) => {
      visited.push(url);
      return new Response(null, { status: 302, headers: { location: 'https://site-falso.example/produto' } });
    };
    await expect(resolveMercadoLivreAffiliateShortLink('https://meli.la/abc', fetcher))
      .rejects.toThrow('domínio não autorizado');
    expect(visited).toEqual(['https://meli.la/abc']);
  });

  it('rejeita resposta HTTP com erro', async () => {
    const fetcher = async () => new Response(null, { status: 404 });
    await expect(resolveMercadoLivreAffiliateShortLink('https://meli.la/abc', fetcher))
      .rejects.toThrow('HTTP 404');
  });

  it('limita a quantidade de redirecionamentos', async () => {
    let calls = 0;
    const fetcher = async () => {
      calls++;
      return new Response(null, { status: 302, headers: { location: `https://meli.la/${calls + 1}` } });
    };
    await expect(resolveMercadoLivreAffiliateShortLink('https://meli.la/1', fetcher))
      .rejects.toThrow('limite de redirecionamentos');
    expect(calls).toBe(6);
  });

  it('rejeita um link curto que não termine em página do Mercado Livre', async () => {
    const fetcher = async () => new Response(null, { status: 200 });
    await expect(resolveMercadoLivreAffiliateShortLink('https://meli.la/abc', fetcher))
      .rejects.toThrow('não terminou em um endereço oficial');
  });

  it('encontra o anúncio em uma página intermediária por URL canônica', async () => {
    const fetcher = async (url: string) => {
      if (url === 'https://meli.la/abc') {
        return new Response(null, { status: 302, headers: { location: 'https://www.mercadolivre.com.br/social/compartilhar/abc' } });
      }
      return new Response(
        '<html><head><link rel="canonical" href="https://www.mercadolivre.com.br/patinete/p/MLB987654"><meta property="og:url" content="https://www.mercadolivre.com.br/patinete/p/MLB987654"></head></html>',
        { status: 200, headers: { 'content-type': 'text/html' } },
      );
    };

    const result = await resolveMercadoLivreAffiliateShortLink('https://meli.la/abc', fetcher);
    expect(result.affiliateUrl).toBe('https://meli.la/abc');
    expect(result.productUrl).toBe('https://www.mercadolivre.com.br/patinete/p/MLB987654');
  });

  it('encontra o ID MLB no estado da página intermediária quando não há URL canônica', async () => {
    const fetcher = async (url: string) => url === 'https://meli.la/abc'
      ? new Response(null, { status: 302, headers: { location: 'https://www.mercadolivre.com.br/social/abc' } })
      : new Response('<script>window.__STATE__ = {"item_id":"MLB765432"}</script>', {
          status: 200, headers: { 'content-type': 'text/html' },
        });

    const result = await resolveMercadoLivreAffiliateShortLink('https://meli.la/abc', fetcher);
    expect(result.productUrl).toBe('https://www.mercadolivre.com.br/p/MLB765432');
  });

  it('encontra ID numérico em item_id na página intermediária', async () => {
    const fetcher = async (url: string) => url === 'https://meli.la/abc'
      ? new Response(null, { status: 302, headers: { location: 'https://www.mercadolivre.com.br/social/abc' } })
      : new Response('<script>window.__STATE__ = {"item_id":7654321,"title":"Produto compartilhado"}</script>', {
          status: 200, headers: { 'content-type': 'text/html' },
        });

    const result = await resolveMercadoLivreAffiliateShortLink('https://meli.la/abc', fetcher);
    expect(result.productUrl).toBe('https://www.mercadolivre.com.br/p/MLB7654321');
    expect(result.affiliateUrl).toBe('https://meli.la/abc');
  });

  it('rejeita página intermediária genérica sem ID ou URL de anúncio', async () => {
    const fetcher = async (url: string) => url === 'https://meli.la/abc'
      ? new Response(null, { status: 302, headers: { location: 'https://www.mercadolivre.com.br/social/compartilhar' } })
      : new Response('<html><title>Mercado Libre</title><meta property="og:image" content="https://http2.mlstatic.com/logo.webp"></html>', {
          status: 200, headers: { 'content-type': 'text/html' },
        });
    await expect(resolveMercadoLivreAffiliateShortLink('https://meli.la/abc', fetcher))
      .rejects.toThrow('identificar o anúncio no destino do link curto');
  });

  it('não aceita URL canônica de domínio externo como anúncio', async () => {
    const fetcher = async (url: string) => url === 'https://meli.la/abc'
      ? new Response(null, { status: 302, headers: { location: 'https://www.mercadolivre.com.br/social/abc' } })
      : new Response('<link rel="canonical" href="https://example.com/p/MLB123456">', {
          status: 200, headers: { 'content-type': 'text/html' },
        });

    await expect(resolveMercadoLivreAffiliateShortLink('https://meli.la/abc', fetcher))
      .rejects.toThrow(/identificar o anúncio/i);
  });
});
