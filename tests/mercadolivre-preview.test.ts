import { describe, expect, it } from 'vitest';
import { prepareMercadoLivrePreview, prepareMercadoLivreLinkPreview, parseMercadoLivrePreviewCommand } from '../src/mercadolivre-preview.ts';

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

describe('prévia automática pelo link do Mercado Livre', () => {
  const productHtml = (image: string) => `
    <html><head>
      <meta property="og:title" content="Patinete Infantil 3 Rodas">
      <meta property="product:price:amount" content="52.90">
      <meta property="og:image" content="${image}">
    </head><body></body></html>
  `;

  const makeFetcher = (image: string) => async (url: string) => {
    if (url === 'https://meli.la/2VdgeQr') {
      return new Response(null, {
        status: 302,
        headers: { location: 'https://www.mercadolivre.com.br/patinete/p/MLB123456' },
      });
    }
    return new Response(productHtml(image), {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });
  };

  it('leva a imagem oficial validada até a prévia automática', async () => {
    const preview = await prepareMercadoLivreLinkPreview(
      'https://meli.la/2VdgeQr',
      makeFetcher('https://http2.mlstatic.com/D_NQ_NP_123456-MLB.webp'),
    );

    expect(preview.image).toBe('https://http2.mlstatic.com/D_NQ_NP_123456-MLB.webp');
    expect(preview.affiliateUrl).toBe('https://meli.la/2VdgeQr');
    expect(preview.buttonUrl).toBe('https://meli.la/2VdgeQr');
    expect(preview.name).toBe('Patinete Infantil 3 Rodas');
  });

  it('não inclui imagem externa na prévia automática', async () => {
    const preview = await prepareMercadoLivreLinkPreview(
      'https://meli.la/2VdgeQr',
      makeFetcher('https://imagem-external.example/arquivo.jpg'),
    );

    expect(preview.image).toBeNull();
    expect(preview.affiliateUrl).toBe('https://meli.la/2VdgeQr');
  });

  it('usa link público alternativo somente após HTTP 403 e preserva o link de afiliado', async () => {
    const publicUrl = 'https://www.mercadolivre.com.br/patinete/p/MLB123456';
    const fetcher = async (url: string) => {
      if (url === 'https://meli.la/2VdgeQr') return new Response(null, { status: 403 });
      if (url === publicUrl) {
        return new Response(productHtml('https://http2.mlstatic.com/foto.webp'), {
          status: 200, headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      }
      throw new Error('URL inesperada: ' + url);
    };

    const preview = await prepareMercadoLivreLinkPreview(
      'https://meli.la/2VdgeQr', fetcher, publicUrl,
    );

    expect(preview.productUrl).toBe(publicUrl);
    expect(preview.affiliateUrl).toBe('https://meli.la/2VdgeQr');
    expect(preview.buttonUrl).toBe('https://meli.la/2VdgeQr');
    expect(preview.caption).toContain('https://meli.la/2VdgeQr');
    expect(preview.name).toBe('Patinete Infantil 3 Rodas');
  });

  it('combina a API oficial com o HTML e monta oferta com preço, desconto e foto', async () => {
    const productUrl = 'https://www.mercadolivre.com.br/patinete/p/MLB123456';
    const fetcher = async (url: string) => {
      if (url === 'https://meli.la/2VdgeQr') {
        return new Response(null, { status: 302, headers: { location: productUrl } });
      }
      if (url === 'https://api.mercadolibre.com/items/MLB123456') {
        return new Response(JSON.stringify({
          id: 'MLB123456',
          title: 'Patinete Infantil 3 Rodas LED',
          price: 52.9,
          original_price: 78.99,
          thumbnail: 'https://http2.mlstatic.com/patinete.webp',
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response('<meta property="og:title" content="Patinete Infantil 3 Rodas LED">', {
        status: 200, headers: { 'content-type': 'text/html' },
      });
    };

    const preview = await prepareMercadoLivreLinkPreview('https://meli.la/2VdgeQr', fetcher);
    expect(preview.price).toBe(52.9);
    expect(preview.originalPrice).toBe(78.99);
    expect(preview.image).toBe('https://http2.mlstatic.com/patinete.webp');
    expect(preview.caption).toContain('R$ 52,90');
    expect(preview.caption).toContain('R$ 78,99');
    expect(preview.caption).toContain('33%');
  });

  it('monta prévia pela página pública quando a API oficial responde HTTP 403', async () => {
    const productUrl = 'https://www.mercadolivre.com.br/patinete/p/MLB123456';
    const fetcher = async (url: string) => {
      if (url === 'https://meli.la/2VdgeQr') {
        return new Response(null, { status: 302, headers: { location: productUrl } });
      }
      if (url === 'https://api.mercadolibre.com/items/MLB123456') {
        return new Response(null, { status: 403 });
      }
      if (url === productUrl) {
        return new Response(`
          <html><head>
            <meta property="og:title" content="Patinete Infantil LED ATENTU - R$ 52,90">
            <meta property="product:price:amount" content="52.90">
          </head><body>
            <img data-src="//http2.mlstatic.com/D_NQ_NP_123456-MLB.webp">
          </body></html>`, { status: 200, headers: { 'content-type': 'text/html' } });
      }
      throw new Error('URL inesperada: ' + url);
    };

    const preview = await prepareMercadoLivreLinkPreview('https://meli.la/2VdgeQr', fetcher);
    expect(preview.name).toBe('Patinete Infantil LED ATENTU');
    expect(preview.price).toBe(52.9);
    expect(preview.originalPrice).toBeNull();
    expect(preview.image).toBe('https://http2.mlstatic.com/D_NQ_NP_123456-MLB.webp');
    expect(preview.caption).toContain('R$ 52,90');
    expect(preview.caption).not.toContain('Era:');
    expect(preview.diagnostics).toContain('API oficial do Mercado Livre respondeu HTTP 403.');
  });

  it('usa link público alternativo quando o encurtador retorna página genérica sem anúncio', async () => {
    const publicUrl = 'https://www.mercadolivre.com.br/patinete/p/MLB123456';
    const fetcher = async (url: string) => {
      if (url === 'https://meli.la/2VdgeQr') {
        return new Response(null, { status: 302, headers: { location: 'https://www.mercadolivre.com.br/social/compartilhar' } });
      }
      if (url === 'https://www.mercadolivre.com.br/social/compartilhar') {
        return new Response('<title>Mercado Libre</title>', { status: 200, headers: { 'content-type': 'text/html' } });
      }
      if (url === publicUrl) {
        return new Response(productHtml('https://http2.mlstatic.com/patinete.webp'), {
          status: 200, headers: { 'content-type': 'text/html' },
        });
      }
      if (url === 'https://api.mercadolibre.com/items/MLB123456') return new Response(null, { status: 403 });
      throw new Error('URL inesperada: ' + url);
    };
    const preview = await prepareMercadoLivreLinkPreview('https://meli.la/2VdgeQr', fetcher, publicUrl);
    expect(preview.name).toBe('Patinete Infantil 3 Rodas');
    expect(preview.image).toBe('https://http2.mlstatic.com/patinete.webp');
    expect(preview.affiliateUrl).toBe('https://meli.la/2VdgeQr');
  });

  it('informa que precisa do link público quando o encurtador só entrega uma página genérica', async () => {
    const fetcher = async (url: string) => {
      if (url === 'https://meli.la/2VdgeQr') {
        return new Response(null, { status: 302, headers: { location: 'https://www.mercadolivre.com.br/social/compartilhar' } });
      }
      return new Response('<title>Mercado Libre</title>', { status: 200, headers: { 'content-type': 'text/html' } });
    };
    await expect(prepareMercadoLivreLinkPreview('https://meli.la/2VdgeQr', fetcher))
      .rejects.toThrow('link público do produto');
  });

  it('não aceita link alternativo fora do domínio oficial', async () => {
    const fetcher = async () => new Response(null, { status: 403 });
    await expect(prepareMercadoLivreLinkPreview(
      'https://meli.la/2VdgeQr', fetcher, 'https://site-falso.example/produto',
    )).rejects.toThrow('domínio oficial mercadolivre.com.br');
  });
});
