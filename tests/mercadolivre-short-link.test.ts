import { describe, expect, it, vi } from 'vitest';
import { resolveMercadoLivreAffiliateShortLink } from '../src/mercadolivre-short-link.ts';

describe('resolvedor de link curto do Mercado Livre', () => {
  it('mantém o link de afiliado original e separa o destino do produto', async () => {
    const fetcher = vi.fn(async () => new Response(null, {
      status: 200,
      headers: { 'Content-Type': 'text/plain' },
    }));
    Object.defineProperty(fetcher, 'mock', { value: fetcher.mock });
    const wrapped = async (url: string, init?: RequestInit) => {
      expect(url).toBe('https://meli.la/2VdgeQr');
      expect(init?.redirect).toBe('follow');
      return Object.assign(await fetcher(), {
        url: 'https://www.mercadolivre.com.br/patinete-infantil/p/MLB123456',
      });
    };

    const result = await resolveMercadoLivreAffiliateShortLink(
      'https://meli.la/2VdgeQr',
      wrapped,
    );

    expect(result.affiliateUrl).toBe('https://meli.la/2VdgeQr');
    expect(result.productUrl).toBe('https://www.mercadolivre.com.br/patinete-infantil/p/MLB123456');
  });

  it('rejeita links que não sejam do domínio meli.la', async () => {
    const fetcher = vi.fn();
    await expect(resolveMercadoLivreAffiliateShortLink('https://example.com/x', fetcher))
      .rejects.toThrow('somente links https://meli.la/');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejeita redirecionamento para domínio externo', async () => {
    const fetcher = async () => Object.assign(new Response(null, { status: 200 }), {
      url: 'https://site-falso.example/produto',
    });
    await expect(resolveMercadoLivreAffiliateShortLink('https://meli.la/abc', fetcher))
      .rejects.toThrow('não redirecionou para um anúncio oficial');
  });

  it('rejeita resposta HTTP com erro', async () => {
    const fetcher = async () => Object.assign(new Response(null, { status: 404 }), {
      url: 'https://www.mercadolivre.com.br/',
    });
    await expect(resolveMercadoLivreAffiliateShortLink('https://meli.la/abc', fetcher))
      .rejects.toThrow('HTTP 404');
  });
});
