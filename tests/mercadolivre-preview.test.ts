import { describe, expect, it } from 'vitest';
import { prepareMercadoLivrePreview, parseMercadoLivrePreviewCommand } from '../src/mercadolivre-preview.ts';

describe('prévia manual do Mercado Livre', () => {
  it('interpreta o comando privado com os dados da oferta', () => {
    const input = parseMercadoLivrePreviewCommand('/mlprevia https://meli.la/abc | Patinete Infantil | 52,90 | 78,99 | 4,6 | 50.000 | infantil');
    expect(input).toMatchObject({
      affiliateUrl: 'https://meli.la/abc',
      name: 'Patinete Infantil',
      price: 52.9,
      originalPrice: 78.99,
      rating: 4.6,
      sales: 50000,
      niche: 'infantil',
    });
  });

  it('prepara a legenda e preserva o link de afiliado no texto e no botão', async () => {
    const fetcher = async (url: string) => {
      if (url === 'https://meli.la/2VdgeQr') {
        return new Response(null, { status: 302, headers: { location: 'https://www.mercadolivre.com.br/patinete/p/MLB123456' } });
      }
      return new Response(null, { status: 200 });
    };

    const preview = await prepareMercadoLivrePreview({
      affiliateUrl: 'https://meli.la/2VdgeQr',
      name: 'Patinete Infantil 3 Rodas Dobrável LED ATENTU Scooter',
      price: 52.9,
      originalPrice: 78.99,
      rating: 4.6,
      sales: 50000,
      niche: 'infantil',
    }, fetcher);

    expect(preview.affiliateUrl).toBe('https://meli.la/2VdgeQr');
    expect(preview.buttonUrl).toBe('https://meli.la/2VdgeQr');
    expect(preview.productUrl).toContain('mercadolivre.com.br');
    expect(preview.caption).toContain('https://meli.la/2VdgeQr');
    expect(preview.caption).toContain('R$ 52,90');
    expect(preview.caption).toContain('R$ 78,99');
  });

  it('rejeita preço anterior menor ou igual ao atual', async () => {
    await expect(prepareMercadoLivrePreview({
      affiliateUrl: 'https://meli.la/x',
      name: 'Produto',
      price: 50,
      originalPrice: 50,
    }, async () => new Response(null, { status: 200 }))).rejects.toThrow('maior que o preço atual');
  });

  it('não aceita nome vazio', async () => {
    await expect(prepareMercadoLivrePreview({
      affiliateUrl: 'https://meli.la/x',
      name: ' ',
    }, async () => new Response(null, { status: 200 }))).rejects.toThrow('nome do produto');
  });
});
