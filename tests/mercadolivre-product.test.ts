import { describe, expect, it } from 'vitest';
import { fetchMercadoLivreProductApi, inferMercadoLivreNiche, parseMercadoLivreProductHtml } from '../src/mercadolivre-product.ts';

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
        <meta property="og:image" content="https://http2.mlstatic.com/meli-plus-campaign.webp">
      </head><body>
        <img src="https://http2.mlstatic.com/D_NQ_NP_123.webp" alt="Patinete Infantil 3 Rodas LED">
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

  it('prefere foto do anúncio a logo genérico do site', () => {
    const html = `
      <meta property="og:title" content="Patinete infantil">
      <meta property="og:image" content="https://http2.mlstatic.com/logo.webp">
      <img data-src="https://http2.mlstatic.com/D_NQ_NP_123456-MLB.webp" alt="Patinete infantil">
    `;
    expect(parseMercadoLivreProductHtml(html).image)
      .toBe('https://http2.mlstatic.com/D_NQ_NP_123456-MLB.webp');
  });

  it('ignora banner Meli+ em og:image e não o envia como foto do produto', () => {
    const html = `
      <meta property="og:title" content="Patinete Infantil 3 Rodas Com Led Dobrável">
      <meta property="og:image" content="https://http2.mlstatic.com/meli-plus-campaign.webp">
      <img src="https://http2.mlstatic.com/banner-campaign.webp" alt="Meli+ por apenas R$ 74,90 por mês">
    `;
    expect(parseMercadoLivreProductHtml(html).image).toBeNull();
  });

  it('seleciona somente imagem com texto acessível correspondente ao produto', () => {
    const html = `
      <meta property="og:title" content="Patinete Infantil 3 Rodas Com Led Dobrável">
      <meta property="og:image" content="https://http2.mlstatic.com/meli-plus-campaign.webp">
      <img src="https://http2.mlstatic.com/banner.webp" alt="Meli+ assinatura">
      <img src="https://http2.mlstatic.com/patinete.webp" alt="Patinete Infantil 3 Rodas">
    `;
    expect(parseMercadoLivreProductHtml(html).image).toBe('https://http2.mlstatic.com/patinete.webp');
  });

  it('não aceita logo do Mercado Livre como foto do produto', () => {
    const html = `
      <meta property="og:title" content="Patinete infantil">
      <meta property="og:image" content="https://http2.mlstatic.com/logo.webp">
    `;
    expect(parseMercadoLivreProductHtml(html).image).toBeNull();
  });

  it('aceita imagens oficiais e normaliza URLs HTTP da infraestrutura do Mercado Livre', () => {
    const safe = parseMercadoLivreProductHtml('<meta property="og:title" content="Patinete infantil"><img alt="Patinete infantil" src="https://http2.mlstatic.com/D_NQ_NP_123.webp">');
    expect(safe.image).toBe('https://http2.mlstatic.com/D_NQ_NP_123.webp');

    const external = parseMercadoLivreProductHtml('<meta property="og:title" content="Patinete infantil"><img alt="Patinete infantil" src="https://example.com/image.jpg">');
    expect(external.image).toBeNull();

    const insecure = parseMercadoLivreProductHtml('<meta property="og:title" content="Patinete infantil"><img alt="Patinete infantil" src="http://http2.mlstatic.com/image.jpg">');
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

  it('extrai preço anterior e avaliação dos componentes visuais da página social', () => {
    const html = [
      '<meta property="og:title" content="Patinete Infantil 3 Rodas Com Led Dobrável">',
      '<meta property="product:price:amount" content="56.90">',
      '<s class="andes-money-amount andes-money-amount--previous">',
      '<span class="andes-money-amount__currency-symbol">R$</span>',
      '<span class="andes-money-amount__fraction">78</span>',
      '<span class="andes-money-amount__cents">99</span>',
      '</s>',
      '<span class="ui-pdp-reviews__rating__average">4.6</span>',
    ].join('');
    expect(parseMercadoLivreProductHtml(html)).toMatchObject({
      name: 'Patinete Infantil 3 Rodas Com Led Dobrável',
      price: 56.9,
      originalPrice: 78.99,
      rating: 4.6,
    });
  });

  it('extrai avaliação de estados JSON alternativos usados em páginas sociais', () => {
    const html = `
      <meta property="og:title" content="Patinete Infantil 3 Rodas">
      <script type="application/json">
        {"socialProduct":{"reviewSummary":{"rating_average":4.6,"total_reviews":128}}}
      </script>
    `;
    expect(parseMercadoLivreProductHtml(html).rating).toBe(4.6);
  });

  it('extrai nota de microdados e rótulos acessíveis sem confundir contagem de avaliações', () => {
    const microdata = `
      <meta property="og:title" content="Patinete Infantil 3 Rodas">
      <meta itemprop="ratingValue" content="4.6">
      <span>128 avaliações</span>
    `;
    expect(parseMercadoLivreProductHtml(microdata).rating).toBe(4.6);

    const accessible = `
      <meta property="og:title" content="Patinete Infantil 3 Rodas">
      <span aria-label="Avaliação 4,6 de 5 estrelas"></span>
      <span>128 avaliações</span>
    `;
    expect(parseMercadoLivreProductHtml(accessible).rating).toBe(4.6);
  });

  it('não interpreta contagem de reviews ou vendas como nota', () => {
    const html = `
      <meta property="og:title" content="Patinete Infantil 3 Rodas">
      <div class="ui-pdp-reviews__amount">128 avaliações</div>
      <div>50.000 vendidos</div>
    `;
    expect(parseMercadoLivreProductHtml(html).rating).toBeNull();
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

  it('consulta a média de avaliações pela API oficial e não bloqueia a prévia se ela falhar', async () => {
    const calls: string[] = [];
    const api = async (url: string, init?: RequestInit) => {
      calls.push(url);
      expect((init?.headers as Record<string, string>).authorization).toBe('Bearer token-de-teste');
      if (url === 'https://api.mercadolibre.com/items/MLB123456') {
        return Response.json({
          id: 'MLB123456', title: 'Patinete Infantil 3 Rodas LED', price: 52.9,
          original_price: 78.99, thumbnail: 'https://http2.mlstatic.com/patinete.webp',
        });
      }
      if (url === 'https://api.mercadolibre.com/reviews/item/MLB123456') {
        return Response.json({ rating_average: 4.8, stars: 5 });
      }
      throw new Error('URL inesperada: ' + url);
    };
    const result = await fetchMercadoLivreProductApi(
      'https://www.mercadolivre.com.br/patinete/p/MLB123456', api, 'token-de-teste',
    );
    expect(result.data?.rating).toBe(4.8);
    expect(calls).toEqual([
      'https://api.mercadolibre.com/items/MLB123456',
      'https://api.mercadolibre.com/reviews/item/MLB123456',
    ]);

    const unavailable = await fetchMercadoLivreProductApi(
      'https://www.mercadolivre.com.br/patinete/p/MLB123456',
      async (url: string) => url === 'https://api.mercadolibre.com/items/MLB123456'
        ? Response.json({ id: 'MLB123456', title: 'Patinete Infantil', price: 52.9 })
        : new Response('unavailable', { status: 404 }),
      'token-de-teste',
    );
    expect(unavailable.data?.rating).toBeNull();
    expect(unavailable.data?.price).toBe(52.9);
    expect(unavailable.diagnostic).toContain('HTTP 404');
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
        <img data-src="//http2.mlstatic.com/D_NQ_NP_123456-MLB.webp" alt="Patinete Infantil LED">
      </body></html>`;
    expect(parseMercadoLivreProductHtml(html).image)
      .toBe('https://http2.mlstatic.com/D_NQ_NP_123456-MLB.webp');
  });

  it('recupera imagem de URL oficial embutida em script e rejeita domínio externo', () => {
    const html = `
      <html><head><meta property="og:title" content="Patinete Infantil LED"></head>
      <script type="application/json">
        {"item":{"id":"MLB123456","title":"Patinete Infantil LED","price":52.9,"image":"https://http2.mlstatic.com/D_NQ_NP_987654-MLB.webp"}}
      </script>
      <img data-src="https://images.example/foto.webp" alt="Patinete infantil LED">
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

  it('associa imagem a card social com título e preço mesmo sem ID MLB', () => {
    const html = `
      <meta property="og:title" content="Patinete Infantil 3 Rodas Com Led Dobrável">
      <meta property="og:image" content="https://http2.mlstatic.com/meli-plus-campaign.webp">
      <script type="application/json">
        {"card":{"title":"Patinete Infantil 3 Rodas Com Led Dobrável","price":56.9,
          "image":"https://http2.mlstatic.com/patinete-real.webp"}}
      </script>
    `;
    expect(parseMercadoLivreProductHtml(html).image)
      .toBe('https://http2.mlstatic.com/patinete-real.webp');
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
