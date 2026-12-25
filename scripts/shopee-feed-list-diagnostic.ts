import { ShopeeClient } from '../src/shopee.js';

const appId = process.env.SHOPEE_APP_ID;
const secret = process.env.SHOPEE_SECRET;
if (!appId || !secret) throw new Error('Credenciais Shopee ausentes.');

const client = new ShopeeClient(appId, secret);

async function main() {
  const query = `{
    full: listItemFeeds(feedMode: FULL) {
      feeds { datafeedId referenceId datafeedName description totalCount date feedMode }
    }
    delta: listItemFeeds(feedMode: DELTA) {
      feeds { datafeedId referenceId datafeedName description totalCount date feedMode }
    }
  }`;
  const data = await client.gql<{
    full: { feeds: { datafeedId: string; referenceId: string; datafeedName: string; description: string; totalCount: number; date: string; feedMode: string }[] };
    delta: { feeds: { datafeedId: string; referenceId: string; datafeedName: string; description: string; totalCount: number; date: string; feedMode: string }[] };
  }>(query);
  console.log(JSON.stringify({
    ok: true,
    fullFeeds: data.full?.feeds ?? [],
    deltaFeeds: data.delta?.feeds ?? [],
    note: 'Consulta somente de metadados de feeds; nenhum arquivo/dado de produto foi baixado, nenhuma publicação/link/deploy/alteração de produção.'
  }, null, 2));
}
main().catch((error) => {
  console.error(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }));
  process.exit(1);
});
