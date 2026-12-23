import { createHash } from 'node:crypto';

const appId = process.env.SHOPEE_APP_ID;
const secret = process.env.SHOPEE_SECRET;
if (!appId || !secret) throw new Error('Missing Shopee API secrets');

const datafeedId = '428536169534861312_FULL_2026-12-21';
const start = 60000;
const end = 75000;
const counters = {
  rows: 0,
  withPrice: 0,
  withSalePrice: 0,
  saleBelowPrice: 0,
  saleEqualPrice: 0,
  saleAbovePrice: 0,
  saleMissing: 0,
  discountPresent: 0,
  discountMatchesCalculation: 0,
  discountDiffersFromCalculation: 0,
  withModelIds: 0,
  withMultipleModelIds: 0,
};
const samples = { discounted: [], equal: [], missingSale: [], multipleModels: [], target: [], fieldKeys: [], sellerShopFields: [] };
let lastStatus = 0;
let errors = [];

const number = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(String(value).replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : null;
};
const countIds = (value) => {
  if (!value) return 0;
  return String(value).split(/[,;|]/).map((part) => part.trim()).filter(Boolean).length;
};
const collectFieldPaths = (value, prefix = '', depth = 0) => {
  if (!value || typeof value !== 'object' || depth > 3) return;
  for (const [key, child] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (!samples.fieldKeys.includes(path) && samples.fieldKeys.length < 160) samples.fieldKeys.push(path);
    if (/shop|seller|merchant|vendor/i.test(path) && !samples.sellerShopFields.includes(path) && samples.sellerShopFields.length < 80) samples.sellerShopFields.push(path);
    collectFieldPaths(child, path, depth + 1);
  }
};
const compactSample = (item) => ({
  itemid: String(item.itemid ?? ''),
  price: item.price ?? null,
  sale_price: item.sale_price ?? null,
  discount_percentage: item.discount_percentage ?? null,
  modelIdCount: countIds(item.model_ids),
  modelNameCount: countIds(item.model_names),
  shop_name: item.shop_name ?? null,
  product_link: item.product_link ?? null,
  product_short_link: item['product_short link'] ?? null,
});

for (let offset = start; offset < end; offset += 500) {
  const query = `query { sample: getItemFeedData(datafeedId: "${datafeedId}", offset: ${offset}, limit: 500) { rows { columns updateType } } }`;
  const payload = JSON.stringify({ query });
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHash('sha256').update(`${appId}${timestamp}${payload}${secret}`).digest('hex');
  const response = await fetch('https://open-api.affiliate.shopee.com.br/graphql', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `SHA256 Credential=${appId}, Timestamp=${timestamp}, Signature=${signature}`,
    },
    body: payload,
  });
  lastStatus = response.status;
  const body = await response.json();
  if (body.errors?.length) {
    errors = body.errors.map((error) => ({ message: error.message, code: error.extensions?.code }));
    break;
  }

  const rows = body.data?.sample?.rows ?? [];
  for (const row of rows) {
    try {
      const item = JSON.parse(row.columns);
      collectFieldPaths(item);
      counters.rows++;
      const price = number(item.price);
      const salePrice = number(item.sale_price);
      const discount = number(item.discount_percentage);
      if (price !== null) counters.withPrice++;
      if (salePrice !== null) counters.withSalePrice++;
      if (discount !== null && discount > 0) counters.discountPresent++;

      if (salePrice === null) {
        counters.saleMissing++;
        if (samples.missingSale.length < 4) samples.missingSale.push(compactSample(item));
      } else if (price !== null) {
        if (salePrice < price) {
          counters.saleBelowPrice++;
          const calculated = Math.round((1 - salePrice / price) * 100);
          if (discount !== null && calculated === Math.round(discount)) counters.discountMatchesCalculation++;
          else if (discount !== null) counters.discountDiffersFromCalculation++;
          if (samples.discounted.length < 5) samples.discounted.push({ ...compactSample(item), calculatedDiscount: calculated });
        } else if (salePrice === price) {
          counters.saleEqualPrice++;
          if (samples.equal.length < 4) samples.equal.push(compactSample(item));
        } else {
          counters.saleAbovePrice++;
        }
      }

      const modelCount = countIds(item.model_ids);
      if (item.model_ids) counters.withModelIds++;
      if (modelCount > 1) {
        counters.withMultipleModelIds++;
        if (samples.multipleModels.length < 4) samples.multipleModels.push(compactSample(item));
      }
      if (String(item.itemid) === '46806113236') samples.target.push(compactSample(item));
    } catch {
      // Ignora somente linhas que não sejam JSON válido.
    }
  }
  if (rows.length < 500) break;
}

const liveComparisons = [];
for (const itemId of ['46806113236']) {
  const query = `{ productOfferV2(itemId: ${itemId}, page: 1, limit: 1) { nodes { itemId productName priceMin priceMax priceDiscountRate shopId shopName } } }`;
  const payload = JSON.stringify({ query });
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHash('sha256').update(`${appId}${timestamp}${payload}${secret}`).digest('hex');
  try {
    const response = await fetch('https://open-api.affiliate.shopee.com.br/graphql', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `SHA256 Credential=${appId}, Timestamp=${timestamp}, Signature=${signature}`,
      },
      body: payload,
      signal: AbortSignal.timeout(15000),
    });
    const body = await response.json();
    if (body.errors?.length) {
      liveComparisons.push({ itemId, errors: body.errors.map((error) => ({ message: error.message, code: error.extensions?.code })) });
    } else {
      const offer = body.data?.productOfferV2?.nodes?.[0] ?? null;
      liveComparisons.push(offer ? {
        itemId,
        shopId: offer.shopId ?? null,
        shopName: offer.shopName ?? null,
        priceMin: offer.priceMin,
        priceMax: offer.priceMax,
        priceDiscountRate: offer.priceDiscountRate,
      } : { itemId, offer: null });
    }
  } catch (error) {
    liveComparisons.push({ itemId, requestError: error instanceof Error ? error.message : String(error) });
  }
}
console.log(JSON.stringify({ httpStatus: lastStatus, range: { start, end }, counters, samples, liveComparisons, errors }, null, 2));
