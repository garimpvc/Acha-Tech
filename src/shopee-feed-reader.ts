import type { ShopeeClient } from './shopee.ts';
import { commitShopeeFeedBatch, type ShopeeFeedCache, type ShopeeFeedCacheCommit } from './shopee-feed-cache.ts';
import { makeShopeeCatalogKey, planShopeeFeedScan, type ShopeeFeedScanState } from './shopee-feed-scan.ts';
import { isShopeeFeedCacheFresh, verifyShopeeFeedPrices, type VerifiedShopeePrices } from './shopee-feed-pricing.ts';

export async function readShopeeFeedBatch(
  client: ShopeeClient,
  feedId: string,
  totalRows: number | null,
  previousCheckpoint: ShopeeFeedScanState | null,
  previousCache: ShopeeFeedCache | null,
  nowIso: string,
  allowedItemIds: ReadonlySet<string>,
  maxRowsPerRun = 5000,
  catalogKey?: string,
): Promise<ShopeeFeedCacheCommit> {
  const plan = planShopeeFeedScan(previousCheckpoint, feedId, totalRows, {
    pageSize: 500,
    maxRowsPerRun,
    // Use a chave seller-aware do catálogo, quando fornecida pelo fluxo chamador.
    // O fallback mantém compatibilidade com chamadas que só conhecem itemIds.
    catalogKey: catalogKey ?? makeShopeeCatalogKey(allowedItemIds),
  });
  const pages: { offset: number; rows: { columns: string }[] }[] = [];
  for (const offset of plan.offsets) {
    const query = `query { sample: getItemFeedData(datafeedId: ${JSON.stringify(feedId)}, offset: ${offset}, limit: 500) { rows { columns updateType } } }`;
    const data = await client.gql<{ sample: { rows: { columns: string; updateType?: string }[] } }>(query);
    const rows = data.sample?.rows;
    if (!Array.isArray(rows)) throw new Error(`Resposta inválida do feed no offset ${offset}`);
    pages.push({ offset, rows: rows.map((row) => ({ columns: row.columns })) });
    if (rows.length < 500) break;
  }
  return commitShopeeFeedBatch(previousCache, plan, pages, nowIso, allowedItemIds);
}

export interface ShopeePricingAudit {
  feed: { price: unknown; sale_price: unknown; discount_percentage: unknown; model_ids?: unknown; model_names?: unknown } | null;
  live: { priceMin: unknown; priceMax: unknown; priceDiscountRate: unknown } | null;
  verification: VerifiedShopeePrices | null;
  status:
    | 'verified'
    | 'verified-live-api'
    | 'verified-product-page'
    | 'no-discount'
    | 'live-price-mismatch'
    | 'discount-mismatch'
    | 'discount-math-mismatch'
    | 'multiple-models'
    | 'invalid-price'
    | 'feed-not-found'
    | 'feed-row-stale'
    | 'live-offer-not-found';
}

export async function auditCachedShopeeItemPrice(
  client: ShopeeClient,
  cache: ShopeeFeedCache | null,
  itemId: string,
  shopId: string,
  now?: Date,
  maxAgeHours?: number,
): Promise<ShopeePricingAudit> {
  if (!shopId.trim()) return { feed: null, live: null, verification: null, status: 'feed-not-found' };
  const feedItem = (await import('./shopee-feed-cache.ts')).getShopeeFeedItem(cache, itemId, shopId);
  if (!feedItem) return { feed: null, live: null, verification: null, status: 'feed-not-found' };
  // A validade do lote não pode renovar linhas antigas que vieram de páginas anteriores.
  if (now && maxAgeHours !== undefined && !isShopeeFeedCacheFresh(feedItem.scannedAt, now, maxAgeHours)) {
    return { feed: null, live: null, verification: null, status: 'feed-row-stale' };
  }
  const offers = await client.productOffers({ itemId, page: 1, limit: 50 });
  const live = offers.find((offer) => String(offer.itemId) === itemId && String(offer.shopId ?? '') === shopId);
  const feed = {
    price: feedItem.price,
    sale_price: feedItem.sale_price,
    discount_percentage: feedItem.discount_percentage,
    model_ids: feedItem.model_ids,
    model_names: feedItem.model_names,
  };
  if (!live) return { feed, live: null, verification: null, status: 'live-offer-not-found' };
  const livePrices = {
    priceMin: live.priceMin,
    priceMax: live.priceMax,
    priceDiscountRate: live.priceDiscountRate,
  };
  const verification = verifyShopeeFeedPrices(feedItem, livePrices);
  return {
    feed,
    live: livePrices,
    verification,
    status: verification.reason,
  };
}

export async function verifyCachedShopeeItemPrice(
  client: ShopeeClient,
  cache: ShopeeFeedCache | null,
  itemId: string,
  shopId: string,
): Promise<VerifiedShopeePrices | null> {
  const audit = await auditCachedShopeeItemPrice(client, cache, itemId, shopId);
  return audit.verification;
}
