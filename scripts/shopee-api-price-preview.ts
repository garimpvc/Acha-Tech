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
const sampleItemId = '23396710160';
const categories = ['higiene bebê', 'organização cozinha', 'decoração casa', 'brinquedo infantil'];

type PreviewOffer = RawOffer & { price?: string | number };
type PreviewResult = {
  category: string;
  itemId: string | null;
  productName: string | null;
  apiPrice: string | number | null;
  priceMin: string | number | null;
  priceMax: string | number | null;
  discountRate: string | number | null;
  pageTitleFound: boolean;
  pageImageFound: boolean;
  pageItemIdMatched: boolean;
  originalPriceFoundOnPage: number | null;
};

async function queryOffers(args: string): Promise<PreviewOffer[]> {
  const query = `{ productOfferV2(${args}) { nodes { itemId productName productLink price priceMin priceMax priceDiscountRate } } }`;
  const data = await client.gql<{ productOfferV2?: { nodes?: PreviewOffer[] } }>(query);
  return data.productOfferV2?.nodes ?? [];
}

async function inspectOffer(category: string, offer: PreviewOffer): Promise<PreviewResult> {
  const current = Number(offer.priceMin);
  const discount = Number(offer.priceDiscountRate);
  const page = offer.productLink
    ? await enrichShopee(offer.productLink, fetch, Number.isFinite(current) && current > 0 ? current : null, discount)
    : { title: null, image: null, itemId: null, originalPrice: null, price: null };
  return {
    category,
    itemId: offer.itemId == null ? null : String(offer.itemId),
    productName: offer.productName ?? null,
    apiPrice: offer.price ?? null,
    priceMin: offer.priceMin ?? null,
    priceMax: offer.priceMax ?? null,
    discountRate: offer.priceDiscountRate ?? null,
    pageTitleFound: Boolean(page.title),
    pageImageFound: Boolean(page.image),
    pageItemIdMatched: Boolean(page.itemId && offer.itemId && String(page.itemId) === String(offer.itemId)),
    originalPriceFoundOnPage: page.originalPrice,
  };
}

try {
  const schemaQuery = `{ __type(name: "ProductOfferV2") { name fields { name type { kind name ofType { kind name ofType { kind name } } } } } }`;
  const schema = await client.gql<{ __type?: { fields?: { name: string }[] } | null }>(schemaQuery);
  const schemaFields = schema.__type?.fields?.map((field) => field.name) ?? null;

  const results: PreviewResult[] = [];
  const baseline = await queryOffers(`itemId: ${sampleItemId}, page: 1, limit: 1`);
  if (baseline[0]) results.push(await inspectOffer('produto-base', baseline[0]));

  for (const category of categories) {
    const offers = await queryOffers(`keyword: ${JSON.stringify(category)}, page: 1, limit: 2`);
    for (const offer of offers) {
      results.push(await inspectOffer(category, offer));
    }
  }

  console.log(JSON.stringify({
    ok: true,
    schemaIntrospection: schemaFields ? 'available' : 'type_not_found',
    schemaHasOriginalPriceField: Boolean(schemaFields?.some((field) =>
      /^(originalPrice|priceBeforeDiscount|priceOriginal|price_before_discount)$/i.test(field)
    )),
    schemaHasPriceField: Boolean(schemaFields?.includes('price')),
    testedProducts: results.length,
    results,
    note: 'Consultas somente de leitura à Shopee e leitura das páginas dos produtos. Nenhuma publicação, geração de link curto, alteração de produção ou deploy foi executado. O campo price está sendo investigado; não é tratado como preço original sem validação.',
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
