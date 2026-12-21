// Bounded read-only pagination probe; no full feed scan.
import { ShopeeClient } from '../src/shopee.js';

const appId = process.env.SHOPEE_APP_ID;
const secret = process.env.SHOPEE_SECRET;
if (!appId || !secret) throw new Error('Credenciais Shopee ausentes.');
const client = new ShopeeClient(appId, secret);

type Feed = { datafeedId: string; datafeedName: string; totalCount: number };
type Page = { rows: { columns: string; updateType?: string | null }[]; pageInfo: { offset: number; limit: number; totalCount: number; hasMore: boolean } };

async function main() {
  const feeds = await client.gql<{ listItemFeeds: { feeds: Feed[] } }>(
    '{ listItemFeeds(feedMode: FULL) { feeds { datafeedId datafeedName totalCount } } }'
  );
  const feed = feeds.listItemFeeds.feeds.find(f => f.datafeedName === 'Shopee Brasil - 2022');
  if (!feed) throw new Error('Feed FULL de teste não encontrado.');
  const results = [];
  for (const limit of [500, 501, 1000]) {
    const id = feed.datafeedId.replaceAll('\\\\', '\\\\\\\\').replaceAll('"', '\\\\"');
    const query = `{ getItemFeedData(datafeedId: "${id}", offset: 0, limit: ${limit}) { rows { columns updateType } pageInfo { offset limit totalCount hasMore } } }`;
    try {
      const result = await client.gql<{ getItemFeedData: Page }>(query);
      results.push({ requestedLimit: limit, returnedRows: result.getItemFeedData.rows.length, pageInfo: result.getItemFeedData.pageInfo });
    } catch (error) {
      results.push({ requestedLimit: limit, error: error instanceof Error ? error.message : String(error) });
    }
  }
  console.log(JSON.stringify({ ok: true, feed: feed.datafeedName, feedTotal: feed.totalCount, results, note: 'Somente três consultas de paginação no feed FULL menor; nenhum conteúdo de produto é publicado ou armazenado.' }, null, 2));
}
main().catch(error => { console.error(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) })); process.exit(1); });
