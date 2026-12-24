import { describe, expect, it } from 'vitest';
import { fetchMercadoLivreProductApi, inferMercadoLivreNiche, parseMercadoLivreProductHtml } from '../src/mercadolivre-product.ts';
import { prepareMercadoLivreLinkPreview } from '../src/mercadolivre-preview.ts';

describe('extração pública do Mercado Livre', () => {
  it('classifica termos infantis compostos sem confundir carrinho comum', () => {
    expect(inferMercadoLivreNiche('Carrinho de bebê 3 em 1')).toBe('infantil');
    expect(inferMercadoLivreNiche('Cadeira de alimentação para bebê')).toBe('infantil');
    expect(inferMercadoLivreNiche('Kit maternidade recém-nascido')).toBe('infantil');
    expect(inferMercadoLivreNiche('Carrinho organizador multiuso')).toBe('geral');
  });

  it('lê os campos disponíveis e classifica produto infantil', () => {
    const html = `
      <html><head>
        <meta property="og:title" content="Patinete Infantil 3 Rodas LED | Mercado Livre">
        <meta property="product:price:amount" content="52.90">
        <meta property="og:image" content="https://http2.mlstatic.com/D_NQ_NP_123.webp">
      </head><body>
        <script type="application/ld+json">
          {"@type":"Product","name":"Patinete Infantil","offers":{"price":"52.90"},"aggregateRating":{"ratingValue":"4.6"}}
        </script>
        <div>"original_price":78.99</div>
        <div>"sold_quantity":50000</div>
      </body></html>`;
    expect(parseMercadoLivreProductHtml(html)).toMatchObject({
      name: 'Patinete Infantil 3 Rodas LED',
      price: 52.9,
      originalPrice: 78.99,
      rating: 4.6,
      sales: 50000,
      niche: 'infantil',
      image: 'https://http2.mlstatic.com/D_NQ_NP_123.webp',
    });
  });

  it('remove preço anexado ao final do título e usa como preço atual apenas como fallback', () => {
    const data = parseMercadoLivreProductHtml(
      '<meta property="og:title" content="Patinete Infantil 3 Rodas LED ATENTU Scooter - R$ 52,90"><meta property="product:price:amount" content="78.99">',
    );
    expect(data.name).toBe('Patinete Infantil 3 Rodas LED ATENTU Scooter');
    expect(data.price).toBe(52.9);
    expect(data.originalPrice).toBeNull();
  });

  it('prioriza preço visível na página sobre preço divergente da API e preserva a imagem', async () => {
    const fetcher = async (url: string) => {
      if (url === 'https://meli.la/abc') {
        return new Response(null, { status: 302, headers: { location: 'https://www.mercadolivre.com.br/patinete/p/MLB123456' } });
      }
      if (url === 'https://api.mercadolibre.com/items/MLB123456') {
        return new Response(JSON.stringify({
          id: 'MLB123456',
          title: 'Patinete Infantil 3 Rodas LED ATENTU Scooter',
          price: 78.99,
          thumbnail: 'https://http2.mlstatic.com/patinete.webp',
          pictures: [],
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response(
        '<meta property="og:title" content="Patinete Infantil 3 Rodas LED ATENTU Scooter - R$ 52,90"><meta property="product:price:amount" content="78.99">',
        { status: 200, headers: { 'content-type': 'text/html' } },
      );
    };
    const preview = await prepareMercadoLivreLinkPreview('https://meli.la/abc', fetcher);
    expect(preview.name).toBe('Patinete Infantil 3 Rodas LED ATENTU Scooter');
    expect(preview.price).toBe(52.9);
    expect(preview.originalPrice).toBeNull();
    expect(preview.image).toBe('https://http2.mlstatic.com/patinete.webp');
    expect(preview.caption).toContain('Agora: <b>R$ 52,90</b>');
    expect(preview.caption).not.toContain('Era:');
    expect(preview.diagnostics?.some(value => value.includes('Preço divergente'))).toBe(true);
  });

  it('não mistura preço anterior da API com preço atual divergente da página', async () => {
    const fetcher = async (url: string) => {
      if (url === 'https://meli.la/abc') {
        return new Response(null, { status: 302, headers: { location: 'https://www.mercadolivre.com.br/patinete/p/MLB123456' } });
      }
      if (url === 'https://api.mercadolibre.com/items/MLB123456') {
        return new Response(JSON.stringify({
          id: 'MLB123456',
          title: 'Patinete Infantil LED',
          price: 78.99,
          original_price: 99.99,
          thumbnail: 'https://http2.mlstatic.com/patinete.webp',
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response(
        '<meta property="og:title" content="Patinete Infantil LED - R$ 52,90"><meta property="product:price:amount" content="52.90">',
        { status: 200, headers: { 'content-type': 'text/html' } },
      );
    };
    const preview = await prepareMercadoLivreLinkPreview('https://meli.la/abc', fetcher);
    expect(preview.price).toBe(52.9);
    expect(preview.originalPrice).toBeNull();
    expect(preview.caption).toContain('Agora: <b>R$ 52,90</b>');
    expect(preview.caption).not.toContain('Era:');
    expect(preview.caption).not.toMatch(/\d+% OFF/);
  });

  it('usa título da página e entende vendas compactas em milhares e milhões', () => {
    const thousands = parseMercadoLivreProductHtml('<title>Brinquedo educativo infantil - Mercado Livre</title><div>2,5 mil vendidos</div>');
    expect(thousands.name).toBe('Brinquedo educativo infantil');
    expect(thousands.sales).toBe(2500);
    expect(thousands.niche).toBe('infantil');

    const millions = parseMercadoLivreProductHtml('<title>Garrafa térmica inox - Mercado Livre</title><div>1,2 milhões vendidos</div>');
    expect(millions.sales).toBe(1_200_000);
  });

  it('não inventa dados ausentes e usa canal geral quando não é infantil', () => {
    const data = parseMercadoLivreProductHtml('<meta property="og:title" content="Garrafa térmica inox">');
    expect(data).toMatchObject({
      name: 'Garrafa térmica inox',
      price: null,
      originalPrice: null,
      rating: null,
      sales: null,
      niche: 'geral',
    });
  });

  it('monta prévia usando apenas o link e preserva o link de afiliado', async () => {
    const calls: string[] = [];
    const fetcher = async (url: string, init?: RequestInit) => {
      calls.push(url);
      if (url === 'https://meli.la/abc') {
        return new Response(null, { status: 302, headers: { location: 'https://www.mercadolivre.com.br/patinete/p/MLB123456' } });
      }
      return new Response('<meta property="og:title" content="Patinete Infantil LED"><meta property="product:price:amount" content="52.90">', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
    };
    const preview = await prepareMercadoLivreLinkPreview('https://meli.la/abc', fetcher);
    expect(preview.name).toBe('Patinete Infantil LED');
    expect(preview.niche).toBe('infantil');
    expect(preview.buttonUrl).toBe('https://meli.la/abc');
    expect(preview.caption).toContain('https://meli.la/abc');
    expect(calls).toEqual([
      'https://meli.la/abc',
      'https://api.mercadolibre.com/items/MLB123456',
      'https://www.mercadolivre.com.br/patinete/p/MLB123456',
    ]);
  });

  it('bloqueia redirecionamento da página para domínio externo', async () => {
    let productHits = 0;
    const fetcher = async (url: string) => {
      if (url === 'https://meli.la/abc') {
        return new Response(null, { status: 302, headers: { location: 'https://www.mercadolivre.com.br/p/MLB123456' } });
      }
      productHits++;
      if (productHits === 1) return new Response(null, { status: 200 });
      return new Response(null, { status: 302, headers: { location: 'https://example.com/steal' } });
    };
    await expect(prepareMercadoLivreLinkPreview('https://meli.la/abc', fetcher))
      .rejects.toThrow('domínios oficiais');
  });

  it('prefere foto do anúncio a logo genérico do site', () => {
    const html = `
      <meta property="og:title" content="Patinete infantil">
      <meta property="og:image" content="https://http2.mlstatic.com/logo.webp">
      <img data-src="https://http2.mlstatic.com/D_NQ_NP_123456-MLB.webp" alt="Patinete infantil">
    `;
    expect(parseMercadoLivreProductHtml(html).image)
      .toBe('https://http2.mlstatic.com/D_NQ_NP_123456-MLB.webp');
  });

  it('não aceita logo do Mercado Livre como foto do produto', () => {
    const html = `
      <meta property="og:title" content="Patinete infantil">
      <meta property="og:image" content="https://http2.mlstatic.com/logo.webp">
    `;
    expect(parseMercadoLivreProductHtml(html).image).toBeNull();
  });

  it('aceita imagens oficiais e normaliza URLs HTTP da infraestrutura do Mercado Livre', () => {
    const safe = parseMercadoLivreProductHtml('<meta property="og:title" content="Patinete infantil"><meta property="og:image" content="https://http2.mlstatic.com/D_NQ_NP_123.webp">');
    expect(safe.image).toBe('https://http2.mlstatic.com/D_NQ_NP_123.webp');

    const external = parseMercadoLivreProductHtml('<meta property="og:title" content="Patinete infantil"><meta property="og:image" content="https://example.com/image.jpg">');
    expect(external.image).toBeNull();

    const insecure = parseMercadoLivreProductHtml('<meta property="og:title" content="Patinete infantil"><meta property="og:image" content="http://http2.mlstatic.com/image.jpg">');
    expect(insecure.image).toBe('https://http2.mlstatic.com/image.jpg');
  });

  it('aceita imagem JSON-LD em objeto somente quando a URL é confiável', () => {
    const trusted = parseMercadoLivreProductHtml('<script type="application/ld+json">{"@type":"Product","name":"Patinete infantil","image":{"url":"https://http2.mlstatic.com/item.webp"}}</script>');
    expect(trusted.image).toBe('https://http2.mlstatic.com/item.webp');

    const untrusted = parseMercadoLivreProductHtml('<script type="application/ld+json">{"@type":"Product","name":"Patinete infantil","image":{"url":"https://example.com/item.webp"}}</script>');
    expect(untrusted.image).toBeNull();
  });

  it('extrai imagem, preço atual e preço anterior de estruturas alternativas da página', () => {
    const html = `
      <meta property="og:title" content="Patinete Infantil 3 Rodas LED">
      <script type="application/json">
        {"item":{"id":"MLB123456","title":"Patinete Infantil 3 Rodas LED","price":{"amount":52.9},"original_price":78.99,"pictures":[{"secure_url":"http://http2.mlstatic.com/patinete.webp"}]}}
      </script>`;
    expect(parseMercadoLivreProductHtml(html)).toMatchObject({
      name: 'Patinete Infantil 3 Rodas LED',
      price: 52.9,
      originalPrice: 78.99,
      image: 'https://http2.mlstatic.com/patinete.webp',
    });
  });

  it('interpreta fração e centavos do componente de preço do Mercado Livre', () => {
    const html = `
      <title>Patinete Infantil - Mercado Livre</title>
      <span class="andes-money-amount__fraction">1.299</span>
      <span class="andes-money-amount__cents">90</span>`;
    expect(parseMercadoLivreProductHtml(html).price).toBe(1299.9);
  });

  it('consulta a API pública oficial e recupera preço, preço anterior e foto', async () => {
    const api = async (url: string) => {
      expect(url).toBe('https://api.mercadolibre.com/items/MLB123456');
      return new Response(JSON.stringify({
        id: 'MLB123456',
        title: 'Patinete Infantil 3 Rodas LED',
        price: 52.9,
        original_price: 78.99,
        thumbnail: 'http://http2.mlstatic.com/patinete.webp',
        pictures: [],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const data = await fetchMercadoLivreProductApi(
      'https://www.mercadolivre.com.br/patinete/p/MLB123456', api,
    );
    expect(data.data).toMatchObject({
      name: 'Patinete Infantil 3 Rodas LED',
      price: 52.9,
      originalPrice: 78.99,
      image: 'https://http2.mlstatic.com/patinete.webp',
      niche: 'infantil',
    });
    expect(data.diagnostic).toBeNull();
  });

  it('registra quando a API oficial exige autorização', async () => {
    const api = async (_url: string, init?: RequestInit) => {
      expect((init?.headers as Record<string, string>).authorization).toBe('Bearer token-de-teste');
      return new Response(null, { status: 401 });
    };
    const result = await fetchMercadoLivreProductApi(
      'https://www.mercadolivre.com.br/patinete/p/MLB123456', api, 'token-de-teste',
    );
    expect(result.data).toBeNull();
    expect(result.diagnostic).toContain('HTTP 401');
  });

  it('recupera imagem do anúncio em atributos de carregamento tardio', () => {
    const html = `
      <html><head><meta property="og:title" content="Patinete Infantil LED"></head>
      <body>
        <img data-src="//http2.mlstatic.com/D_NQ_NP_123456-MLB.webp" alt="produto">
      </body></html>`;
    expect(parseMercadoLivreProductHtml(html).image)
      .toBe('https://http2.mlstatic.com/D_NQ_NP_123456-MLB.webp');
  });

  it('recupera imagem de URL oficial embutida em script e rejeita domínio externo', () => {
    const html = `
      <html><head><meta property="og:title" content="Patinete Infantil LED"></head>
      <script>window.__DATA__ = {"picture":"https:\\/\\/http2.mlstatic.com\\/D_NQ_NP_987654-MLB.webp"}</script>
      <img data-src="https://images.example/foto.webp">
      </html>`;
    expect(parseMercadoLivreProductHtml(html).image)
      .toBe('https://http2.mlstatic.com/D_NQ_NP_987654-MLB.webp');
  });


  it('ignora og:title genérico quando o JSON-LD contém o nome real do produto', () => {
    const html = `
      <meta property="og:title" content="Mercado Livre">
      <meta property="twitter:title" content="Mercado Livre">
      <script type="application/ld+json">
        {"@type":"Product","name":"Patinete Infantil 3 Rodas LED","offers":{"price":"52.90"}}
      </script>
    `;
    expect(parseMercadoLivreProductHtml(html)).toMatchObject({
      name: 'Patinete Infantil 3 Rodas LED',
      price: 52.9,
      niche: 'infantil',
    });
  });

  it('usa título do estado do produto quando os metadados sociais são genéricos', () => {
    const html = `
      <meta property="og:title" content="Mercado Livre">
      <script type="application/json">
        {"item":{"id":"MLB123456","title":"Patinete Infantil LED 3 Rodas","price":{"amount":52.9}}}
      </script>
    `;
    expect(parseMercadoLivreProductHtml(html)).toMatchObject({
      name: 'Patinete Infantil LED 3 Rodas',
      price: 52.9,
      niche: 'infantil',
    });
  });

  it('extrai o primeiro produto de cards embutidos em página social', () => {
    const html = `
      <script type="application/json">
        {"items":[
          {"item_id":"MLB7654321","title":"Organizador Infantil com 6 Gavetas",
           "price":{"amount":89.9},"original_price":119.9,
           "thumbnail":"https://http2.mlstatic.com/organizador.webp",
           "permalink":"https://www.mercadolivre.com.br/organizador/p/MLB7654321"}
        ]}
      </script>
    `;
    expect(parseMercadoLivreProductHtml(html)).toMatchObject({
      name: 'Organizador Infantil com 6 Gavetas',
      price: 89.9,
      originalPrice: 119.9,
      niche: 'infantil',
      image: 'https://http2.mlstatic.com/organizador.webp',
    });
  });

  it('bloqueia HTML sem nome identificável, inclusive a página genérica em espanhol', () => {
    expect(() => parseMercadoLivreProductHtml('<html><title>Mercado Livre</title></html>'))
      .toThrow('identificar o nome do produto');
    expect(() => parseMercadoLivreProductHtml('<html><title>Mercado Libre</title><meta property="og:image" content="https://http2.mlstatic.com/logo.webp"></html>'))
      .toThrow('identificar o nome do produto');
  });
});
