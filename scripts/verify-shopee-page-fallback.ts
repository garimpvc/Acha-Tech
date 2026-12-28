import { mkdir, writeFile } from 'node:fs/promises';
import { ShopeeClient } from '../src/shopee.ts';
import { enrichShopee } from '../src/shopeelink.ts';
import { parseShopeeFeedRow, type ShopeeFeedItem } from '../src/shopee-feed-scan.ts';
import { verifyShopeeLiveOfferDiscount, verifyShopeeProductPagePrice } from '../src/shopee-feed-pricing.ts';

for (const key of ['SHOPEE_APP_ID', 'SHOPEE_SECRET', 'SHOPEE_FEED_ID']) {
  if (!process.env[key]?.trim()) throw new Error(`Configuração ausente: ${key}. Nenhuma publicação será feita.`);
}

const client = new ShopeeClient(process.env.SHOPEE_APP_ID!, process.env.SHOPEE_SECRET!);
const rows: { columns: string }[] = [];
for (let offset = 0; offset < 5000; offset += 500) {
  const query = `query { sample: getItemFeedData(datafeedId: ${JSON.stringify(process.env.SHOPEE_FEED_ID)}, offset: ${offset}, limit: 500) { rows { columns updateType } } }`;
  const data = await client.gql<{ sample?: { rows?: { columns: string }[] } }>(query);
  const batch = data.sample?.rows;
  if (!Array.isArray(batch)) throw new Error(`Resposta inválida do Feed no offset ${offset}.`);
  rows.push(...batch);
  if (batch.length < 500) break;
}

const seen = new Set<string>();
const candidates = rows
  .map(row => parseShopeeFeedRow({ columns: row.columns }))
  .filter((item): item is ShopeeFeedItem => Boolean(item?.itemId && item.shopId))
  .filter(item => {
    const key = `${item.itemId}:${item.shopId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  })
  .slice(0, 30);

const attempts: Array<Record<string, unknown>> = [];
let verifiedCount = 0;
for (const item of candidates) {
  if (verifiedCount > 0 || attempts.length >= 8) break;
  try {
    const offers = await client.productOffers({ itemId: item.itemId, page: 1, limit: 50 });
    const offer = offers.find(candidate =>
      String(candidate.itemId ?? '') === item.itemId &&
      String(candidate.shopId ?? '') === item.shopId
    );
    if (!offer) {
      attempts.push({ itemId: item.itemId, shopId: item.shopId, result: 'exact-live-offer-not-found' });
      continue;
    }
    const live = {
      priceMin: offer.priceMin,
      priceMax: offer.priceMax,
      priceDiscountRate: offer.priceDiscountRate,
    };
    const api = verifyShopeeLiveOfferDiscount(live);
    if (!api.verified || api.reason !== 'verified-live-api-rate' || api.discount < 5) {
      attempts.push({ itemId: item.itemId, shopId: item.shopId, result: 'live-api-not-eligible', reason: api.reason });
      continue;
    }
    if (Math.abs(Number(offer.priceMax) - Number(offer.priceMin)) > 0.01) {
      attempts.push({ itemId: item.itemId, shopId: item.shopId, result: 'variant-range-skipped' });
      continue;
    }
    const page = await enrichShopee(offer.productLink ?? '', fetch, api.currentPrice, api.discount);
    const verified = verifyShopeeProductPagePrice(api.currentPrice, page.originalPrice, api.discount, false);
    const record = {
      itemId: item.itemId,
      shopId: item.shopId,
      currentPrice: api.currentPrice,
      apiDiscount: api.discount,
      pageStatus: page.pageStatus,
      htmlLength: page.htmlLength,
      pageError: page.pageError,
      extractedOriginalPrice: page.originalPrice,
      verification: verified,
    };
    attempts.push(record);
    if (verified.verified && verified.originalPrice !== null) verifiedCount++;
  } catch (error) {
    attempts.push({ itemId: item.itemId, shopId: item.shopId, result: 'request-error', error: error instanceof Error ? error.message : String(error) });
  }
}

await mkdir('artifacts', { recursive: true });
await writeFile('artifacts/shopee-page-fallback-check.json', JSON.stringify({
  mode: 'read-only; Feed row is deliberately not passed to fallback verification',
  feedRowsScanned: rows.length,
  candidateCount: candidates.length,
  attempts,
  verifiedOriginalPriceCount: verifiedCount,
}, null, 2));
console.log(JSON.stringify({ feedRowsScanned: rows.length, candidateCount: candidates.length, attempts, verifiedOriginalPriceCount: verifiedCount }, null, 2));
if (verifiedCount === 0) {
  throw new Error('Nenhuma oferta real conseguiu validar o preço anterior da página oficial. Consulte o artefato shopee-page-fallback-check.json; nenhuma publicação foi feita.');
}
