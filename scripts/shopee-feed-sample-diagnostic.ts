import { ShopeeClient } from '../src/shopee.js';

const appId = process.env.SHOPEE_APP_ID;
const secret = process.env.SHOPEE_SECRET;
if (!appId || !secret) throw new Error('Credenciais Shopee ausentes.');

const client = new ShopeeClient(appId, secret);

async function main() {
  const datafeedId = '428535457031659520_FULL_2026-12-20';
  const query = `{
    getItemFeedData(datafeedId: "${datafeedId}", offset: 0, limit: 5) {
      rows { columns updateType }
      pageInfo { offset limit totalCount hasMore }
    }
  }`;
  const result = await client.gql<{
    getItemFeedData: {
      rows: { columns: string; updateType?: string | null }[];
      pageInfo: { offset: number; limit: number; totalCount: number; hasMore: boolean };
    };
  }>(query);
  console.log(JSON.stringify({
    ok: true,
    datafeedId,
    pageInfo: result.getItemFeedData?.pageInfo,
    sampleCount: result.getItemFeedData?.rows?.length ?? 0,
    rows: result.getItemFeedData?.rows ?? [],
    note: 'Amostra limitada a no máximo cinco linhas do feed oficial. Nenhum download em massa, publicação, link, deploy ou alteração de produção.'
  }, null, 2));
}
main().catch((error) => {
  console.error(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }));
  process.exit(1);
});
