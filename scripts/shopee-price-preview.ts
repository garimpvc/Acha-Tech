import { enrichShopee } from '../src/shopeelink.ts';

const shortUrl = 'https://s.shopee.com.br/AUwOY6Z7X1';
const shopId = '400477897';
const itemId = '23396710160';
const candidates = [
  shortUrl,
  `https://shopee.com.br/product/${shopId}/${itemId}`,
  `https://shopee.com.br/opaanlp/${shopId}/${itemId}`,
];

function compact(value: string, max = 900): string {
  return value.replace(/\\s+/g, ' ').slice(0, max);
}

async function inspect(url: string) {
  const response = await fetch(url, {
    redirect: 'follow',
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36',
      'Accept-Language': 'pt-BR,pt;q=0.9',
    },
  });
  const html = await response.text();
  const scripts = [...html.matchAll(/<script\\b([^>]*)>([\\s\\S]*?)<\\/script>/gi)].slice(0, 35);
  const scriptInventory = scripts.map((m) => ({
    attrs: compact(m[1] ?? '', 220),
    length: (m[2] ?? '').length,
    preview: compact(m[2] ?? '', 450),
  })).filter((s) => /shopee|manifest|page|account|hybrid|rq/i.test(s.attrs) || s.length > 1000).slice(0, 18);

  const priceKeyNames = [...new Set([...html.matchAll(/["']([A-Za-z_$][\\w$]*(?:price|Price|discount|Discount|amount|Amount)[A-Za-z_$\\w]*)["']\\s*:/g)]
    .map((m) => m[1]).slice(0, 80))];

  const dataMarkers = ['__NEXT_DATA__', 'window.__', 'page-manifest', 'productOffer', 'itemDetail', 'item_detail', 'itemid', 'shopid'];
  const markerPresence = Object.fromEntries(dataMarkers.map((marker) => [marker, html.toLowerCase().includes(marker.toLowerCase())]));

  console.log('URL INSPECT:', JSON.stringify({
    requestedUrl: url,
    status: response.status,
    finalUrl: response.url,
    contentType: response.headers.get('content-type'),
    htmlLength: html.length,
    title: html.match(/<title\\b[^>]*>([\\s\\S]*?)<\\/title>/i)?.[1] ?? null,
    markerPresence,
    priceKeyNames,
    scriptInventory,
  }, null, 2));

  return { response, html };
}

console.log('Diagnóstico comparativo de rotas oficiais Shopee. Nenhuma publicação.');
for (const url of candidates) {
  await inspect(url);
}

const result = await enrichShopee(shortUrl, async () => {
  const response = await fetch(shortUrl, {
    redirect: 'follow',
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36',
      'Accept-Language': 'pt-BR,pt;q=0.9',
    },
  });
  return response;
}, 15.50, 56);

console.log('Parser atual:', JSON.stringify({
  title: result.title,
  currentPrice: result.price,
  originalPrice: result.originalPrice,
  itemId: result.itemId,
}, null, 2));

if (result.originalPrice === null) {
  throw new Error('Nenhuma rota testada confirmou um preço anterior pelo parser atual. Não é seguro montar desconto.');
}
