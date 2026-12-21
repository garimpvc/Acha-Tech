import { ShopeeClient, type RawOffer } from '../src/shopee.js';
import { originalPriceFromShopeeHtml } from '../src/shopeelink.js';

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

type PreviewOffer = RawOffer & { price?: string | number };
type PageInspection = {
  httpStatus: number | null;
  finalUrlContainsItemId: boolean;
  htmlLength: number;
  htmlContainsItemId: boolean;
  htmlContainsProductName: boolean;
  htmlTitle: string | null;
  hasOriginalPriceKey: boolean;
  hasPriceMeta: boolean;
  originalPriceCandidate: number | null;
};

async function inspectPage(link: string | undefined, itemId: string, productName: string, currentPrice: number, discountRate: number): Promise<PageInspection> {
  if (!link) return {
    httpStatus: null,
    finalUrlContainsItemId: false,
    htmlLength: 0,
    htmlContainsItemId: false,
    htmlContainsProductName: false,
    htmlTitle: null,
    hasOriginalPriceKey: false,
    hasPriceMeta: false,
    originalPriceCandidate: null,
  };

  try {
    const response = await fetch(link, {
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36',
        'Accept-Language': 'pt-BR,pt;q=0.9',
      },
    });
    const html = response.ok ? (await response.text()).slice(0, 600_000) : '';
    const lowerHtml = html.toLowerCase();
    const titleStart = lowerHtml.indexOf('<title');
    const titleTagEnd = titleStart >= 0 ? lowerHtml.indexOf('>', titleStart) : -1;
    const titleEnd = titleTagEnd >= 0 ? lowerHtml.indexOf('</title>', titleTagEnd) : -1;
    const htmlTitle = titleTagEnd >= 0 && titleEnd > titleTagEnd
      ? html.slice(titleTagEnd + 1, titleEnd).replaceAll('\n', ' ').replaceAll('\r', ' ').slice(0, 120)
      : null;
    return {
      httpStatus: response.status,
      finalUrlContainsItemId: (response.url || link).includes(itemId),
      htmlLength: html.length,
      htmlContainsItemId: html.includes(itemId),
      htmlContainsProductName: Boolean(productName && html.toLowerCase().includes(productName.toLowerCase().slice(0, 30))),
      htmlTitle,
      hasOriginalPriceKey: /price_before_discount|priceBeforeDiscount|original_price|originalPrice/i.test(html),
      hasPriceMeta: /product:price:amount|property=["']og:price/i.test(html),
      originalPriceCandidate: html && currentPrice > 0
        ? originalPriceFromShopeeHtml(html, currentPrice, discountRate)
        : null,
    };
  } catch {
    return {
      httpStatus: null,
      finalUrlContainsItemId: false,
      htmlLength: 0,
      htmlContainsItemId: false,
      htmlContainsProductName: false,
      htmlTitle: null,
      hasOriginalPriceKey: false,
      hasPriceMeta: false,
      originalPriceCandidate: null,
    };
  }
}

try {
  const schemaQuery = `{ __type(name: "ProductOfferV2") { name fields { name type { kind name ofType { kind name ofType { kind name } } } } } }`;
  const schema = await client.gql<{ __type?: { fields?: { name: string; type: unknown }[] } | null }>(schemaQuery);
  const schemaFields = schema.__type?.fields ?? [];
  const priceField = schemaFields.find((field) => field.name === 'price');

  const query = `{ productOfferV2(page: 1, limit: 10) { nodes { itemId productName productLink price priceMin priceMax priceDiscountRate } } }`;
  const data = await client.gql<{ productOfferV2?: { nodes?: PreviewOffer[] } }>(query);
  const offers = data.productOfferV2?.nodes ?? [];
  const results = [];

  for (const offer of offers.slice(0, 5)) {
    const id = String(offer.itemId ?? '');
    const currentPrice = Number(offer.priceMin);
    const discountRate = Number(offer.priceDiscountRate);
    const page = await inspectPage(
      offer.productLink,
      id,
      offer.productName ?? '',
      Number.isFinite(currentPrice) ? currentPrice : 0,
      Number.isFinite(discountRate) ? discountRate : 0,
    );
    results.push({
      itemId: id,
      productName: offer.productName ?? null,
      apiPrice: offer.price ?? null,
      priceMin: offer.priceMin ?? null,
      priceMax: offer.priceMax ?? null,
      discountRate: offer.priceDiscountRate ?? null,
      page,
    });
  }

  const baselineIncluded = results.some((item) => item.itemId === sampleItemId);
  console.log(JSON.stringify({
    ok: true,
    schemaIntrospection: 'available',
    schemaHasOriginalPriceField: schemaFields.some((field) => /^(originalPrice|priceBeforeDiscount|priceOriginal|price_before_discount)$/i.test(field.name)),
    schemaPriceFieldType: priceField?.type ?? null,
    sampleItemId,
    baselineIncluded,
    testedProducts: results.length,
    results,
    note: 'Consulta somente de leitura à Shopee e leitura das páginas dos produtos. Nenhuma publicação, geração de link curto, alteração de produção ou deploy foi executado. O campo price é comparado com priceMin; preço anterior só é considerado se estiver explícito nos dados da página.',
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
