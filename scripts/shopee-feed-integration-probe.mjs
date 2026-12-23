import { ShopeeClient } from '../src/shopee.ts';
import { readShopeeFeedBatch, verifyCachedShopeeItemPrice } from '../src/shopee-feed-probe.ts';

const appId = process.env.SHOPEE_APP_ID;
const secret = process.env.SHOPEE_SECRET;
const feedId = process.env.SHOPEE_FEED_ID?.trim() || '428536169534861312_FULL_2026-12-21';
if (!appId || !secret) throw new Error('Credenciais Shopee ausentes para o teste de leitura real.');

const client = new ShopeeClient(appId, secret);
const result = await readShopeeFeedBatch(
  client,
  feedId,
  500,
  null,
  null,
  new Date().toISOString(),
  new Set(['46806113236']),
);

const discounted = Object.values(result.cache.byItemId).find((item) => {
  const previous = Number(item.price);
  const current = Number(item.sale_price);
  return Number.isFinite(previous) && Number.isFinite(current) && previous > current;
});

let liveCheck = null;
if (discounted) {
  liveCheck = await verifyCachedShopeeItemPrice(client, result.cache, discounted.itemId);
}

console.log(JSON.stringify({
  feedRead: 'success',
  feedId,
  rowsReceived: result.receivedRows,
  acceptedRows: result.acceptedRows,
  invalidRows: result.invalidRows,
  discountedCandidates: Object.values(result.cache.byItemId).filter((item) => Number(item.price) > Number(item.sale_price)).length,
  liveCheck: liveCheck ? {
    verified: liveCheck.verified,
    reason: liveCheck.reason,
    currentPrice: liveCheck.currentPrice,
    originalPrice: liveCheck.originalPrice,
    discount: liveCheck.discount,
  } : null,
}, null, 2));
