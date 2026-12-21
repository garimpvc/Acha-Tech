import { ShopeeClient } from '../src/shopee.js';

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

const itemId = '23396710160';
const client = new ShopeeClient(appId, secret);
try {
  const schemaQuery = `{ __type(name: "ProductOfferV2") { name fields { name type { kind name ofType { kind name ofType { kind name } } } } } }`;
  let schemaFields: string[] | null = null;
  let introspectionStatus = 'unavailable';
  try {
    const schema = await client.gql<{ __type?: { fields?: { name: string }[] } | null }>(schemaQuery);
    schemaFields = schema.__type?.fields?.map((field) => field.name) ?? null;
    introspectionStatus = schemaFields ? 'available' : 'type_not_found';
  } catch (error) {
    introspectionStatus = error instanceof Error ? error.message.slice(0, 240) : 'introspection_error';
  }

  const offers = await client.productOffers({ itemId, limit: 1 });
  const offer = offers[0];
  if (!offer) {
    console.log(JSON.stringify({
      ok: true,
      found: false,
      itemId,
      note: 'A API não retornou oferta para este itemId. Nenhuma publicação foi feita.',
    }, null, 2));
    process.exit(0);
  }

  const result = {
    ok: true,
    found: true,
    itemId: String(offer.itemId ?? itemId),
    productNameAvailable: Boolean(offer.productName),
    priceMin: offer.priceMin ?? null,
    priceMax: offer.priceMax ?? null,
    priceDiscountRate: offer.priceDiscountRate ?? null,
    explicitOriginalPriceFieldReturned: Object.keys(offer).some((key) =>
      /^(originalPrice|priceBeforeDiscount|priceOriginal|price_before_discount)$/i.test(key)
    ),
    introspectionStatus,\n    schemaFields,\n    queriedFields: [
      'itemId', 'productName', 'productLink', 'offerLink', 'imageUrl',
      'priceMin', 'priceMax', 'priceDiscountRate', 'sales', 'ratingStar',
      'commissionRate', 'commission', 'shopName',
    ],
    note: 'Consulta somente de leitura à Shopee Open API. Nenhuma postagem, link curto ou deploy foi executado.',
  };
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  const message = error instanceof Error ? error.message : 'Erro desconhecido';
  console.error(JSON.stringify({
    ok: false,
    error: message,
    note: 'Consulta somente de leitura; nenhuma publicação ou deploy foi executado.',
  }, null, 2));
  process.exit(1);
}
