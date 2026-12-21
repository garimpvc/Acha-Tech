import { ShopeeClient, type RawOffer } from '../src/shopee.js';
import { enrichShopee } from '../src/shopeelink.js';

const appId = process.env.SHOPEE_APP_ID;
const secret = process.env.SHOPEE_SECRET;

if (!appId || !secret) {
  console.error(JSON.stringify({
    ok: false,
    error: 'Credenciais da Shopee ausentes no ambiente do GitHub Actions.',
    appIdConfigured: Boolean(appId),
    secretConfigured: Boolean(secret),
  }));
  process.exit(2);
}

const client = new ShopeeClient(appId, secret);
const itemId = '23396710160';

try {
  const schemaQuery = `{ __type(name: "ProductOfferV2") { name fields { name type { kind name ofType { kind name ofType { kind name } } } } } }`;
  const schema = await client.gql<{ __type?: { fields?: { name: string; type: unknown }[] } | null }>(schemaQuery);
  const schemaFields = schema.__type?.fields ?? [];
  const priceField = schemaFields.find((field) => field.name === 'price');

  const query = `{ productOfferV2(itemId: ${itemId}, page: 1, limit: 1) { nodes { itemId productName productLink price priceMin priceMax priceDiscountRate } } }`;
  const data = await client.gql<{ productOfferV2?: { nodes?: (RawOffer & { price?: string | number })[] } }>(query);
  const offer = data.productOfferV2?.nodes?.[0];

  if (!offer) {
    console.log(JSON.stringify({
      ok: true,
      found: false,
      itemId,
      schemaPriceFieldType: priceField?.type ?? null,
      schemaHasOriginalPriceField: schemaFields.some((field) => /^(originalPrice|priceBeforeDiscount|priceOriginal|price_before_discount)$/i.test(field.name)),
      note: 'Consulta somente de leitura; nenhuma publicação ou deploy foi executado.',
    }, null, 2));
    process.exit(0);
  }

  const currentPrice = Number(offer.priceMin);
  const page = offer.productLink
    ? await enrichShopee(offer.productLink, fetch, Number.isFinite(currentPrice) && currentPrice > 0 ? currentPrice : null, Number(offer.priceDiscountRate))
    : { title: null, image: null, itemId: null, originalPrice: null, price: null };

  console.log(JSON.stringify({
    ok: true,
    found: true,
    itemId: String(offer.itemId ?? itemId),
    productName: offer.productName ?? null,
    apiPrice: offer.price ?? null,
    priceMin: offer.priceMin ?? null,
    priceMax: offer.priceMax ?? null,
    priceDiscountRate: offer.priceDiscountRate ?? null,
    schemaPriceFieldType: priceField?.type ?? null,
    schemaHasOriginalPriceField: schemaFields.some((field) => /^(originalPrice|priceBeforeDiscount|priceOriginal|price_before_discount)$/i.test(field.name)),
    pageTitleFound: Boolean(page.title),
    pageImageFound: Boolean(page.image),
    pageItemIdMatched: Boolean(page.itemId && String(page.itemId) === String(offer.itemId ?? itemId)),
    originalPriceFoundOnPage: page.originalPrice,
    pagePriceMetadata: page.price,
    note: 'Consulta somente de leitura à Shopee e leitura da página do produto. Nenhuma publicação, geração de link curto, alteração de produção ou deploy foi executado. O campo price e o preço extraído da página são diagnósticos; não serão tratados como preço anterior sem validação.',
  }, null, 2));
} catch (error) {
  const message = error instanceof Error ? error.message : 'Erro desconhecido';
  console.error(JSON.stringify({
    ok: false,
    error: message,
    note: 'Consulta somente de leitura; nenhuma publicação ou deploy foi executado.',
  }, null, 2));
  process.exit(1);
}
