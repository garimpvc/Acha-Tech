export interface ShopeeFeedScanState {
  feedId: string;
  nextOffset: number;
  complete: boolean;
  catalogKey?: string;
}

export interface ShopeeFeedScanPlan {
  feedId: string;
  offsets: number[];
  nextOffset: number;
  complete: boolean;
  reset: boolean;
  catalogKey: string;
  pageSize: number;
}

/**
 * Planeja uma fatia determinística do feed FULL.
 * totalRows pode ser null: a API não informa o total; nesse caso o fim
 * é detectado pela primeira página com menos registros que pageSize.
 */
export function planShopeeFeedScan(
  previous: ShopeeFeedScanState | null,
  feedId: string,
  totalRows: number | null,
  options: { pageSize?: number; maxRowsPerRun?: number; catalogKey?: string } = {},
): ShopeeFeedScanPlan {
  const pageSize = options.pageSize ?? 500;
  const maxRowsPerRun = options.maxRowsPerRun ?? 5_000;

  if (!feedId.trim()) throw new Error('feedId obrigatório');
  if (totalRows !== null && (!Number.isInteger(totalRows) || totalRows < 0)) throw new Error('totalRows inválido');
  if (!Number.isInteger(pageSize) || pageSize < 1) throw new Error('pageSize inválido');
  if (!Number.isInteger(maxRowsPerRun) || maxRowsPerRun < pageSize) {
    throw new Error('maxRowsPerRun deve ser pelo menos pageSize');
  }

  const catalogKey = options.catalogKey ?? '';
  const reset = !previous || previous.feedId !== feedId || previous.complete || (previous.catalogKey ?? '') !== catalogKey;
  const start = previous === null || previous.feedId !== feedId || previous.complete || (previous.catalogKey ?? '') !== catalogKey
    ? 0
    : previous.nextOffset;
  if (!Number.isInteger(start) || start < 0 || (totalRows !== null && start > totalRows)) {
    throw new Error('nextOffset inválido para este feed');
  }

  const end = totalRows === null ? start + maxRowsPerRun : Math.min(totalRows, start + maxRowsPerRun);
  const offsets: number[] = [];
  for (let offset = start; offset < end; offset += pageSize) offsets.push(offset);

  return {
    feedId,
    offsets,
    nextOffset: end,
    complete: totalRows !== null && end >= totalRows,
    reset,
    catalogKey,
    pageSize,
  };
}

export interface ShopeeFeedRow {
  columns: string;
}

export interface ShopeeFeedItem {
  itemId: string;
  price: unknown;
  sale_price: unknown;
  discount_percentage: unknown;
  model_ids?: unknown;
  model_names?: unknown;
  shopId?: string | null;
  shop_name?: unknown;
  product_link?: unknown;
}

/** Extrai o sellerId somente de uma URL oficial de produto com estrutura /product/{shopId}/{itemId}. */
export function extractShopeeShopId(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value);
    const match = url.pathname.match(/\/product\/(\d+)\/(\d+)(?:\/|$)/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

/** Converte uma linha oficial do feed sem corrigir nem estimar valores. */
export function parseShopeeFeedRow(row: ShopeeFeedRow): ShopeeFeedItem | null {
  if (typeof row.columns !== 'string' || !row.columns.trim()) return null;
  try {
    const value: unknown = JSON.parse(row.columns);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const item = value as Record<string, unknown>;
    const itemId = item.itemid ?? item.item_id ?? item.itemId;
    if (itemId === null || itemId === undefined || String(itemId).trim() === '') return null;
    return {
      itemId: String(itemId),
      price: item.price,
      sale_price: item.sale_price,
      discount_percentage: item.discount_percentage,
      model_ids: item.model_ids,
      model_names: item.model_names,
      shopId: extractShopeeShopId(item.product_link),
      shop_name: item.shop_name,
      product_link: item.product_link,
    };
  } catch {
    return null;
  }
}

/** Chave determinística do conjunto de itens elegíveis do catálogo atual. */
export function makeShopeeCatalogKey(itemIds: Iterable<string>): string {
  return [...new Set([...itemIds].map((id) => String(id).trim()).filter(Boolean))].sort().join(',');
}
