import { ShopeeClient } from '../src/shopee.js';

const appId = process.env.SHOPEE_APP_ID;
const secret = process.env.SHOPEE_SECRET;
if (!appId || !secret) throw new Error('Credenciais Shopee ausentes.');
const client = new ShopeeClient(appId, secret);

type Feed = { datafeedId: string; datafeedName: string; totalCount: number; date?: string };
type Row = { columns: string; updateType?: string | null };
type Page = {
  rows: Row[];
  pageInfo: { offset: number; limit: number; totalCount: number; hasMore: boolean };
};
type Item = Record<string, unknown>;

function numberValue(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

async function main() {
  const listed = await client.gql<{ listItemFeeds: { feeds: Feed[] } }>(
    '{ listItemFeeds(feedMode: FULL) { feeds { datafeedId datafeedName totalCount date } } }'
  );
  const feed = listed.listItemFeeds.feeds.find(f => f.datafeedName === 'Shopee Brasil - 2022');
  if (!feed) throw new Error('Feed FULL menor não encontrado.');
  if (feed.totalCount > 10000) throw new Error(`Limite de segurança: feed inesperadamente grande (${feed.totalCount}).`);

  const id = feed.datafeedId.replaceAll('\\\\', '\\\\\\\\').replaceAll('"', '\\\\"');
  const stats = {
    pages: 0, rows: 0, parseErrors: 0, updateTypes: {} as Record<string, number>,
    hasPrice: 0, hasSalePrice: 0, hasDiscount: 0, allThree: 0,
    positivePriceAndSale: 0, priceAboveSale: 0, positiveDiscount: 0,
    discountArithmeticMatches: 0, discountArithmeticDiffers: 0,
    examples: [] as Array<{ title: string | null; itemid: string | null; price: number; sale_price: number; discount_percentage: number | null; arithmeticDiscountRounded: number }>
  };

  for (let offset = 0; offset < feed.totalCount; offset += 500) {
    const query = `{ getItemFeedData(datafeedId: "${id}", offset: ${offset}, limit: 500) { rows { columns updateType } pageInfo { offset limit totalCount hasMore } } }`;
    const response = await client.gql<{ getItemFeedData: Page }>(query);
    const page = response.getItemFeedData;
    if (!page || page.pageInfo.offset !== offset || page.rows.length === 0) {
      throw new Error(`Página inesperada no offset ${offset}; interrompendo por segurança.`);
    }
    stats.pages += 1;
    for (const row of page.rows) {
      stats.rows += 1;
      const type = row.updateType || 'UNSPECIFIED';
      stats.updateTypes[type] = (stats.updateTypes[type] || 0) + 1;
      let item: Item;
      try { item = JSON.parse(row.columns) as Item; }
      catch { stats.parseErrors += 1; continue; }

      const price = numberValue(item.price);
      const sale = numberValue(item.sale_price);
      const discount = numberValue(item.discount_percentage);
      if (price !== null) stats.hasPrice += 1;
      if (sale !== null) stats.hasSalePrice += 1;
      if (discount !== null) stats.hasDiscount += 1;
      if (price !== null && sale !== null && discount !== null) stats.allThree += 1;
      if (price === null || sale === null || price <= 0 || sale <= 0) continue;
      stats.positivePriceAndSale += 1;
      if (price <= sale) continue;
      stats.priceAboveSale += 1;
      if (discount === null || discount <= 0) continue;
      stats.positiveDiscount += 1;
      const calculated = Math.round(((price - sale) / price) * 100);
      if (calculated === discount) stats.discountArithmeticMatches += 1;
      else stats.discountArithmeticDiffers += 1;
      if (stats.examples.length < 12 && calculated === discount) {
        stats.examples.push({
          title: typeof item.title === 'string' ? item.title.slice(0, 100) : null,
          itemid: item.itemid == null ? null : String(item.itemid),
          price, sale_price: sale, discount_percentage: discount,
          arithmeticDiscountRounded: calculated
        });
      }
    }
    if (page.rows.length > 500) throw new Error('A API retornou mais de 500 linhas; interrompendo.');
  }

  console.log(JSON.stringify({
    ok: true,
    feed: { name: feed.datafeedName, date: feed.date ?? null, advertisedTotal: feed.totalCount },
    scan: stats,
    interpretation: 'Amostragem integral somente do feed FULL de 10 mil registros. O campo price é tratado como preço de referência do feed, não como prova universal de preço anterior público. Nenhum dado foi persistido e nenhuma oferta foi publicada.'
  }, null, 2));
}

main().catch(error => {
  console.error(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }));
  process.exit(1);
});
