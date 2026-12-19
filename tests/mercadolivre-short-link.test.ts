import { describe, expect, it } from 'vitest';
import { resolveMercadoLivreAffiliateShortLink } from '../src/mercadolivre-short-link.ts';

describe('resolvedor de link curto do Mercado Livre', () => {
  it('mantém o link de afiliado original e separa o destino do produto', async () => {
    const fetcher = async (url: string, init?: RequestInit) => {
      expect(init?.redirect).toBe('manual');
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

  it('rejeita links que não sejam do domínio meli.la sem fazer requisição', async () => {
    let called = false;
    const fetcher = async () => {
      called = true;
      return new Response(null, { status: 200 });
    };
    await expect(resolveMercadoLivreAffiliateShortLink('https://example.com/x', fetcher))
      .rejects.toThrow('somente links https://meli.la/');
    expect(called).toBe(false);
  });

  it('rejeita porta não padrão no link curto antes de fazer requisição', async () => {
    let called = false;
    const fetcher = async () => {
      called = true;
      return new Response(null, { status: 200 });
    };
    await expect(resolveMercadoLivreAffiliateShortLink('https://meli.la:8443/abc', fetcher))
      .rejects.toThrow('somente links https://meli.la/');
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
});
