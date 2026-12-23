import type { ShopeeClient } from './shopee.ts';
import { commitShopeeFeedBatch, type ShopeeFeedCache, type ShopeeFeedCacheCommit } from './shopee-feed-cache.ts';
import { makeShopeeCatalogKey, planShopeeFeedScan, type ShopeeFeedScanState } from './shopee-feed-scan.ts';
import { verifyShopeeFeedPrices, type VerifiedShopeePrices } from './shopee-feed-pricing.ts';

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

export async function verifyCachedShopeeItemPrice(
  client: ShopeeClient,
  cache: ShopeeFeedCache | null,
  itemId: string,
  shopId: string,
): Promise<VerifiedShopeePrices | null> {
  if (!shopId.trim()) return null;
  const feedItem = (await import('./shopee-feed-cache.ts')).getShopeeFeedItem(cache, itemId, shopId);
  if (!feedItem) return null;
  const offers = await client.productOffers({ itemId, page: 1, limit: 50 });
  const live = offers.find((offer) => String(offer.itemId) === itemId && String(offer.shopId ?? '') === shopId);
  if (!live) return null;
  return verifyShopeeFeedPrices(feedItem, {
    priceMin: live.priceMin,
    priceMax: live.priceMax,
    priceDiscountRate: live.priceDiscountRate,
  });
}
