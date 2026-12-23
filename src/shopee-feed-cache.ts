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
  byItemShopKey: Record<string, ShopeeFeedItem>;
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
 * Aplica páginas consecutivas de forma atômica em memória.
 * Uma resposta curta (menos que pageSize) encerra o feed, inclusive se vazia.
 * Sem resposta curta, todas as páginas planejadas precisam estar presentes.
 */
export function commitShopeeFeedBatch(
  previous: ShopeeFeedCache | null,
  plan: ShopeeFeedScanPlan,
  pages: ShopeeFeedPage[],
  updatedAt: string,
  allowedItemIds: ReadonlySet<string>,
): ShopeeFeedCacheCommit {
  if (!updatedAt || !Number.isFinite(Date.parse(updatedAt))) throw new Error('updatedAt inválido');
  if (pages.length === 0 && plan.offsets.length > 0) throw new Error('nenhuma página recebida; checkpoint não confirmado');
  if (pages.length > plan.offsets.length) throw new Error('páginas excedem o plano');

  const expected = [...plan.offsets];
  for (let index = 0; index < pages.length; index++) {
    if (pages[index].offset !== expected[index]) {
      throw new Error('páginas ausentes ou fora de ordem; checkpoint não confirmado');
    }
    if (!Array.isArray(pages[index].rows)) throw new Error('resposta de página inválida');
    if (index < pages.length - 1 && pages[index].rows.length !== plan.pageSize) {
      throw new Error('página curta antes do fim; checkpoint não confirmado');
    }
  }

  const lastPage = pages[pages.length - 1];
  const terminalPage = Boolean(lastPage && lastPage.rows.length < plan.pageSize);
  if (pages.length !== plan.offsets.length && !terminalPage) {
    throw new Error('quantidade de páginas não corresponde ao plano');
  }
  if (pages.length === plan.offsets.length && !terminalPage && plan.offsets.length > 0 &&
      lastPage.offset + lastPage.rows.length !== plan.nextOffset) {
    throw new Error('página final incompleta; checkpoint não confirmado');
  }

  const base: Record<string, ShopeeFeedItem> = plan.reset || !previous || previous.feedId !== plan.feedId
    ? {}
    : { ...previous.byItemShopKey };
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
      if (!item.shopId) { invalidRows++; continue; }
      const key = makeShopeeItemShopKey(item.itemId, item.shopId);
      if (Object.prototype.hasOwnProperty.call(base, key)) duplicateItemIds++;
      base[key] = item;
      acceptedRows++;
    }
  }

  const cache: ShopeeFeedCache = {
    feedId: plan.feedId,
    updatedAt,
    byItemShopKey: base,
    scannedRows: (plan.reset || !previous || previous.feedId !== plan.feedId ? 0 : previous.scannedRows) + receivedRows,
    acceptedRows: (plan.reset || !previous || previous.feedId !== plan.feedId ? 0 : previous.acceptedRows) + acceptedRows,
    invalidRows: (plan.reset || !previous || previous.feedId !== plan.feedId ? 0 : previous.invalidRows) + invalidRows,
    duplicateItemIds: (plan.reset || !previous || previous.feedId !== plan.feedId ? 0 : previous.duplicateItemIds) + duplicateItemIds,
  };

  const checkpointNextOffset = terminalPage
    ? lastPage.offset + lastPage.rows.length
    : plan.nextOffset;
  return {
    cache,
    checkpoint: {
      feedId: plan.feedId,
      nextOffset: checkpointNextOffset,
      complete: plan.complete || terminalPage,
      catalogKey: plan.catalogKey,
    },
    receivedRows,
    acceptedRows,
    invalidRows,
    duplicateItemIds,
  };
}

/** Chave composta: o mesmo item vendido por lojas diferentes são ofertas distintas. */
export function makeShopeeItemShopKey(itemId: string, shopId: string): string {
  return `${itemId.trim()}:${shopId.trim()}`;
}

/** Lookup exato por produto e loja; nunca usa apenas itemId. */
export function getShopeeFeedItem(cache: ShopeeFeedCache | null, itemId: string, shopId: string): ShopeeFeedItem | null {
  if (!cache || !itemId.trim() || !shopId.trim()) return null;
  return cache.byItemShopKey[makeShopeeItemShopKey(itemId, shopId)] ?? null;
}
