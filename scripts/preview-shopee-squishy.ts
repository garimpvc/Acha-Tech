import { ShopeeClient } from '../src/shopee.ts';
import { enrichShopee } from '../src/shopeelink.ts';
import { normalizeOffer } from '../src/catalog.ts';
import { resolveShopeeDisplayPrices } from '../src/shopee-feed-pricing.ts';
import { buildCaption, pickHook } from '../src/copy.ts';

const shortLink = 'https://s.shopee.com.br/115Uwpx7XY';

for (const key of ['SHOPEE_APP_ID', 'SHOPEE_SECRET']) {
  if (!process.env[key]?.trim()) throw new Error(`Segredo ausente: ${key}. Nenhuma publicação foi feita.`);
}

const client = new ShopeeClient(process.env.SHOPEE_APP_ID!, process.env.SHOPEE_SECRET!);
console.log('PRÉVIA SOMENTE LEITURA — Squishy do exemplo');
console.log('Link curto recebido:', shortLink);
console.log('Nenhum cliente Telegram é criado; nenhuma mensagem, estado ou publicação será alterada.');

const page = await enrichShopee(shortLink);
console.log('Resolução do link:', JSON.stringify({
  titleFound: Boolean(page.title),
  itemIdFound: Boolean(page.itemId),
  pagePriceFound: page.price !== null,
}));

let offers = page.itemId
  ? await client.productOffers({ itemId: page.itemId, page: 1, limit: 50 })
  : [];

if (!offers.length) {
  console.log('ID não obtido pelo redirecionamento; tentando buscas curtas compatíveis com o padrão já usado pelo catálogo.');
  const searches = ['squishy queijo', 'squishy', 'brinquedo squishy queijo', 'bloco macio para apertar', 'brinquedo sensorial', 'presente criativo infantil', 'squishy queijo antiestresse'];
  const seen = new Set<string>();
  for (const keyword of searches) {
    for (const sortType of [2, 5]) {
      try {
        const found = await client.productOffers({ keyword, sortType, page: 1, limit: 50 });
        for (const item of found) {
          const key = String(item.itemId ?? '') + ':' + String(item.shopId ?? '');
          if (!seen.has(key)) { seen.add(key); offers.push(item); }
        }
        console.log('Busca concluída: termo ' + keyword + ' / ordenação ' + sortType + ' / ' + found.length + ' oferta(s).');
      } catch (error) {
        console.log('Busca indisponível: termo ' + keyword + ' / ordenação ' + sortType + ' / ' + (error as Error).message);
      }
    }
  }
}

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const expectedTitle = norm('Brinquedo Squishy de Queijo Antiestresse, Bloco Macio para Apertar, Brinquedo Sensorial, Presente Criativo Infantil');
const titleMatches = offers.filter(o => norm(o.productName ?? '') === expectedTitle);
const candidates = titleMatches.filter(o =>
  Number(o.priceMin) === 29.5 &&
  Number(o.priceMax) === 29.5 &&
  Number(o.ratingStar) === 4.8 &&
  // A contagem de vendas varia entre a página e a API; tolera pequena defasagem.
  Math.abs(Number(o.sales) - 796) <= 10
);

console.log(`Ofertas retornadas pela API: ${offers.length}; títulos idênticos: ${titleMatches.length}; anúncios que também conferem preço, nota e vendas: ${candidates.length}`);
for (const c of titleMatches.slice(0, 10)) {
  console.log('CANDIDATA', JSON.stringify({
    name: c.productName ?? null,
    itemId: c.itemId ?? null,
    shopId: c.shopId ?? null,
    shopName: c.shopName ?? null,
    priceMin: c.priceMin ?? null,
    priceMax: c.priceMax ?? null,
    ratingStar: c.ratingStar ?? null,
    sales: c.sales ?? null,
    priceDiscountRate: c.priceDiscountRate ?? null,
  }));
}

if (candidates.length !== 1) {
  console.log('RESULTADO: não foi possível identificar unicamente o Squishy pela API. Nenhum produto será tratado como se fosse o mesmo.');
  process.exit(2);
}

const offer = candidates[0];
const product = normalizeOffer(offer, 'infantil', new Date().toISOString());
if (!product) throw new Error('A oferta identificada não pôde ser normalizada.');

const display = resolveShopeeDisplayPrices(product.discount, null);
const caption = buildCaption({
  hook: pickHook('infantil', 0, product.name),
  name: product.name,
  price: product.price,
  originalPrice: display.originalPrice,
  discount: display.discount,
  rating: product.rating,
  sales: product.sales,
  link: shortLink,
});

console.log('RESULTADO DA API AO VIVO', JSON.stringify({
  itemId: product.itemId,
  shopId: product.shopId,
  seller: product.shop,
  currentPrice: product.price,
  apiDiscountPercent: product.discount,
  previousPrice: display.originalPrice,
}));
console.log('PRÉVIA DA LEGENDA (não enviada):');
console.log(caption);
console.log('CONCLUSÃO: o desconto será exibido se a API informar percentual igual ou superior a 5%; o preço anterior permanece oculto sem validação Feed + vendedor.');
