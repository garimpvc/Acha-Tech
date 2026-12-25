import { ShopeeClient } from '../src/shopee.js';

const appId = process.env.SHOPEE_APP_ID;
const secret = process.env.SHOPEE_SECRET;
if (!appId || !secret) throw new Error('Credenciais Shopee ausentes.');

const client = new ShopeeClient(appId, secret);

type Feed = {
  datafeedId: string;
  datafeedName: string;
  feedMode: string;
  totalCount: number;
  date: string;
};
type Row = { columns: string; updateType?: string | null };

async function readFeed(feed: Feed) {
  const id = feed.datafeedId.replaceAll('\\\\', '\\\\\\\\').replaceAll('"', '\\\\"');
  const query = `{
    getItemFeedData(datafeedId: "${id}", offset: 0, limit: 3) {
      rows { columns updateType }
      pageInfo { offset limit totalCount hasMore }
    }
  }`;
  const result = await client.gql<{
    getItemFeedData: { rows: Row[]; pageInfo: { totalCount: number; hasMore: boolean } };
  }>(query);
  const rows = result.getItemFeedData?.rows ?? [];
  return {
    feed: feed.datafeedName,
    mode: feed.feedMode,
    date: feed.date,
    totalCount: feed.totalCount,
    returned: rows.length,
    sample: rows.map((row) => {
      let data: Record<string, unknown> = {};
      try { data = JSON.parse(row.columns) as Record<string, unknown>; } catch {}
      return {
        itemid: data.itemid ?? data.item_id ?? null,
        title: data.title ?? null,
        price: data.price ?? null,
        sale_price: data.sale_price ?? null,
        discount_percentage: data.discount_percentage ?? null,
        updateType: row.updateType ?? null,
        priceFieldsPresent: ['price', 'sale_price', 'discount_percentage'].every((key) => Object.hasOwn(data, key)),
      };
    }),
  };
}

async function main() {
  const query = `{
    full: listItemFeeds(feedMode: FULL) {
      feeds { datafeedId datafeedName totalCount date feedMode }
    }
    delta: listItemFeeds(feedMode: DELTA) {
      feeds { datafeedId datafeedName totalCount date feedMode }
    }
  }`;
  const feeds = await client.gql<{ full: { feeds: Feed[] }; delta: { feeds: Feed[] } }>(query);
  const names = ['Shopee Brasil - 2022', 'Shopee Oficial BR - 2022'];
  const selected: Feed[] = [];
  for (const name of names) {
    const delta = feeds.delta.feeds.find((f) => f.datafeedName === name);
    const full = feeds.full.feeds.find((f) => f.datafeedName === name);
    if (delta) selected.push(delta);
    if (full) selected.push(full);
  }
  const results = [];
  for (const feed of selected) results.push(await readFeed(feed));
  console.log(JSON.stringify({
    ok: true,
    feedsTested: results.length,
    maxRowsPerFeed: 3,
    results,
    note: 'Somente leitura: no máximo três linhas por feed selecionado. Nenhum download em massa, publicação, geração de link, deploy ou alteração da produção.'
  }, null, 2));
}
main().catch((error) => {
  console.error(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }));
  process.exit(1);
});
