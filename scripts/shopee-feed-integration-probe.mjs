import { ShopeeClient } from '../src/shopee.ts';
import { makeShopeeCatalogKey } from '../src/shopee-feed-scan.ts';
import { readShopeeFeedBatch, verifyCachedShopeeItemPrice } from '../src/shopee-feed-probe.ts';

const appId = process.env.SHOPEE_APP_ID;
const secret = process.env.SHOPEE_SECRET;
const feedId = process.env.SHOPEE_FEED_ID?.trim() || '428536169534861312_FULL_2026-12-21';
if (!appId || !secret) throw new Error('Credenciais Shopee ausentes para o teste de leitura real.');

const client = new ShopeeClient(appId, secret);
const targetItemId = '46806113236';
const allowedItemIds = new Set([targetItemId]);
// A sondagem de integração usa o intervalo 60k–75k, no qual o schema probe
// anterior localizou o produto. Isso NÃO representa o total do feed.
const probeStart = 60_000;
const probeEnd = 75_000;
const result = await readShopeeFeedBatch(
  client,
  feedId,
  probeEnd,
  { feedId, nextOffset: probeStart, complete: false, catalogKey: makeShopeeCatalogKey(allowedItemIds) },
  null,
  new Date().toISOString(),
  allowedItemIds,
  probeEnd - probeStart,
);

const discounted = Object.values(result.cache.byItemShopKey).find((item) => {
  const previous = Number(item.price);
  const current = Number(item.sale_price);
  return Number.isFinite(previous) && Number.isFinite(current) && previous > current;
});

let liveCheck = null;
if (discounted) {
  liveCheck = await verifyCachedShopeeItemPrice(client, result.cache, discounted.itemId, discounted.shopId ?? '');
}

console.log(JSON.stringify({
  feedRead: 'success',
  feedId,
  rowsReceived: result.receivedRows,
  acceptedRows: result.acceptedRows,
  invalidRows: result.invalidRows,
  discountedCandidates: Object.values(result.cache.byItemShopKey).filter((item) => Number(item.price) > Number(item.sale_price)).length,
  targetFound: Boolean(Object.values(result.cache.byItemShopKey).some((item) => item.itemId === targetItemId)),
  liveCheck: liveCheck ? {
    verified: liveCheck.verified,
    reason: liveCheck.reason,
    currentPrice: liveCheck.currentPrice,
    originalPrice: liveCheck.originalPrice,
    discount: liveCheck.discount,
  } : null,
}, null, 2));
