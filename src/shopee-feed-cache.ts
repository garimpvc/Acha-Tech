import {
  parseShopeeFeedRow,
  type ShopeeFeedItem,
  type ShopeeFeedRow,
  type ShopeeFeedScanPlan,
  type ShopeeFeedScanState,
} from './shopee-feed-scan.ts';

export interface ShopeeFeedPage {
  offset: number;
  rows: ShopeeFeedRow[];
}

export interface ShopeeFeedCache {
  feedId: string;
  updatedAt: string;
  byItemId: Record<string, ShopeeFeedItem>;
  scannedRows: number;
  acceptedRows: number;
  invalidRows: number;
  duplicateItemIds: number;
}

export interface ShopeeFeedCacheCommit {
  cache: ShopeeFeedCache;
  checkpoint: ShopeeFeedScanState;
  receivedRows: number;
  acceptedRows: number;
  invalidRows: number;
  duplicateItemIds: number;
}

/**
 * Aplica uma fatia de páginas de forma atômica em memória.
 * O chamador deve persistir cache e checkpoint juntos, em uma única gravação.
 * Em caso de página ausente/fora de ordem, lança erro e não retorna checkpoint.
 */
export function commitShopeeFeedBatch(
  previous: ShopeeFeedCache | null,
  plan: ShopeeFeedScanPlan,
  pages: ShopeeFeedPage[],
  updatedAt: string,
  allowedItemIds: ReadonlySet<string>,
): ShopeeFeedCacheCommit {
  if (!updatedAt || !Number.isFinite(Date.parse(updatedAt))) throw new Error('updatedAt inválido');
  if (pages.length !== plan.offsets.length) throw new Error('quantidade de páginas não corresponde ao plano');

  const expected = [...plan.offsets];
  for (let index = 0; index < pages.length; index++) {
    if (pages[index].offset !== expected[index]) {
      throw new Error('páginas ausentes ou fora de ordem; checkpoint não confirmado');
    }
    if (!Array.isArray(pages[index].rows)) throw new Error('resposta de página inválida');
  }

  const base: Record<string, ShopeeFeedItem> = plan.reset || !previous || previous.feedId !== plan.feedId
    ? {}
    : { ...previous.byItemId };
  let receivedRows = 0;
  let acceptedRows = 0;
  let invalidRows = 0;
  let duplicateItemIds = 0;

  for (const page of pages) {
    receivedRows += page.rows.length;
    for (const row of page.rows) {
      const item = parseShopeeFeedRow(row);
      if (!item) {
        invalidRows++;
        continue;
      }
      if (!allowedItemIds.has(item.itemId)) continue;
      if (Object.prototype.hasOwnProperty.call(base, item.itemId)) duplicateItemIds++;
      base[item.itemId] = item;
      acceptedRows++;
    }
  }

  const cache: ShopeeFeedCache = {
    feedId: plan.feedId,
    updatedAt,
    byItemId: base,
    scannedRows: (plan.reset || !previous || previous.feedId !== plan.feedId ? 0 : previous.scannedRows) + receivedRows,
    acceptedRows: (plan.reset || !previous || previous.feedId !== plan.feedId ? 0 : previous.acceptedRows) + acceptedRows,
    invalidRows: (plan.reset || !previous || previous.feedId !== plan.feedId ? 0 : previous.invalidRows) + invalidRows,
    duplicateItemIds: (plan.reset || !previous || previous.feedId !== plan.feedId ? 0 : previous.duplicateItemIds) + duplicateItemIds,
  };

  return {
    cache,
    checkpoint: {
      feedId: plan.feedId,
      nextOffset: plan.nextOffset,
      complete: plan.complete,
      catalogKey: plan.catalogKey,
    },
    receivedRows,
    acceptedRows,
    invalidRows,
    duplicateItemIds,
  };
}

/** Lookup exato; não faz aproximação por título ou URL. */
export function getShopeeFeedItem(cache: ShopeeFeedCache | null, itemId: string): ShopeeFeedItem | null {
  if (!cache || !itemId.trim()) return null;
  return cache.byItemId[itemId] ?? null;
}
