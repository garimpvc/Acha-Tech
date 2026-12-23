import type { ShopeeClient } from './shopee.ts';
import {
  commitShopeeFeedBatch,
  getShopeeFeedItem,
  type ShopeeFeedCache,
  type ShopeeFeedCacheCommit,
} from './shopee-feed-cache.ts';
import { makeShopeeCatalogKey, planShopeeFeedScan, type ShopeeFeedScanState } from './shopee-feed-scan.ts';
import { verifyShopeeFeedPrices, type VerifiedShopeePrices } from './shopee-feed-pricing.ts';

export interface ShopeeFeedPageResponse {
  rows: Array<{ columns: string; updateType?: string }>;
}

/** Lê uma fatia limitada do feed oficial. Não publica nem persiste estado. */
export async function readShopeeFeedBatch(
  client: ShopeeClient,
  feedId: string,
  totalRows: number | null,
  previousCheckpoint: ShopeeFeedScanState | null,
  previousCache: ShopeeFeedCache | null,
  nowIso: string,
  allowedItemIds: ReadonlySet<string>,
  maxRowsPerRun = 5_000,
): Promise<ShopeeFeedCacheCommit> {
  const plan = planShopeeFeedScan(previousCheckpoint, feedId, totalRows, {
    pageSize: 500,
    maxRowsPerRun,
    catalogKey: makeShopeeCatalogKey(allowedItemIds),
  });
  const pages = [];
  for (const offset of plan.offsets) {
    const query = `query { sample: getItemFeedData(datafeedId: ${JSON.stringify(feedId)}, offset: ${offset}, limit: 500) { rows { columns updateType } } }`;
    const data = await client.gql<{ sample: ShopeeFeedPageResponse }>(query);
    const rows = data.sample?.rows;
    if (!Array.isArray(rows)) throw new Error(`Resposta inválida do feed no offset ${offset}`);
    pages.push({ offset, rows: rows.map((row) => ({ columns: row.columns })) });
    if (rows.length < 500) break;
  }
  return commitShopeeFeedBatch(previousCache, plan, pages, nowIso, allowedItemIds);
}

/** Consulta o item na API ao vivo e só libera o preço anterior se todos os critérios coincidirem. */
export async function verifyCachedShopeeItemPrice(
  client: ShopeeClient,
  cache: ShopeeFeedCache | null,
  itemId: string,
): Promise<VerifiedShopeePrices | null> {
  const candidates = cache ? Object.values(cache.byItemShopKey).filter((item) => item.itemId === itemId && item.shopId) : [];
  if (candidates.length !== 1) return null;
  const feedItem = candidates[0];
  const offers = await client.productOffers({ itemId, page: 1, limit: 100 });
  const live = offers.find((offer) => String(offer.itemId) === itemId && String(offer.shopId ?? '') === feedItem.shopId);
  if (!live) return null;
  return verifyShopeeFeedPrices(feedItem, {
    priceMin: live.priceMin,
    priceMax: live.priceMax,
    priceDiscountRate: live.priceDiscountRate,
  });
}
