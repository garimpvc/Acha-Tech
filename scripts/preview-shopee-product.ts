import { ShopeeClient } from '../src/shopee.ts';
import { enrichShopee } from '../src/shopeelink.ts';
import { parseShopeeFeedRow, type ShopeeFeedItem } from '../src/shopee-feed-scan.ts';
import { verifyShopeeFeedPrices } from '../src/shopee-feed-pricing.ts';

const link = process.argv[2]?.trim();
const requestedShopId = process.argv[3]?.trim() || null;
if (!link || !/^https:\/\/(?:[^/]+\.)?(?:shopee\.com\.br|shope\.ee|shp\.ee)(?:\/|$)/i.test(link)) {
  console.error('Uso: npm run preview:shopee -- <link-Shopee> [shopId-opcional]');
  process.exit(1);
}
for (const key of ['SHOPEE_APP_ID', 'SHOPEE_SECRET', 'SHOPEE_FEED_ID']) {
  if (!process.env[key]?.trim()) throw new Error(`Segredo/configuração ausente: ${key}. Nenhuma publicação foi feita.`);
}
const client = new ShopeeClient(process.env.SHOPEE_APP_ID!, process.env.SHOPEE_SECRET!);
console.log('PRÉVIA SHOPEE — SOMENTE LEITURA');
console.log('Nenhum cliente Telegram é criado; nenhum estado é salvo e nenhuma oferta é publicada.');

const page = await enrichShopee(link);
if (!page.itemId) throw new Error('Não consegui resolver o itemId desse link. Tente um link completo de produto Shopee.');
const itemId = page.itemId;
const offers = await client.productOffers({ itemId, page: 1, limit: 50 });
const matching = offers.filter(o => String(o.itemId) === itemId);
if (!matching.length) throw new Error('A API não retornou ofertas para o itemId resolvido.');

const candidates = matching.filter(o => !requestedShopId || String(o.shopId ?? '') === requestedShopId);
if (candidates.length !== 1) {
  console.log(JSON.stringify({ title: page.title, itemId, sellers: matching.map(o => ({
    shopId: String(o.shopId ?? ''),
    shopName: o.shopName ?? null,
    currentPriceMin: o.priceMin ?? null,
    currentPriceMax: o.priceMax ?? null,
    apiDiscountPercent: o.priceDiscountRate ?? null,
  })) }, null, 2));
  console.error(candidates.length === 0
    ? 'O shopId informado não corresponde a uma oferta retornada.'
    : 'Há mais de um vendedor. Execute novamente informando o shopId desejado como segundo argumento.');
  process.exit(2);
}

const offer = candidates[0];
const shopId = String(offer.shopId ?? '');
if (!shopId) throw new Error('A oferta não contém shopId; não é seguro validar por aproximação.');

const rows: { columns: string }[] = [];
let feedScanComplete = false;
for (let offset = 0; offset < 5000; offset += 500) {
  const query = `query { sample: getItemFeedData(datafeedId: ${JSON.stringify(process.env.SHOPEE_FEED_ID)}, offset: ${offset}, limit: 500) { rows { columns updateType } } }`;
  const data = await client.gql<{ sample?: { rows?: { columns: string; updateType?: string }[] } }>(query);
  const batch = data.sample?.rows;
  if (!Array.isArray(batch)) throw new Error(`Resposta inválida do Feed no offset ${offset}.`);
  rows.push(...batch);
  const parsed = batch.map(row => parseShopeeFeedRow({ columns: row.columns })).filter((x): x is ShopeeFeedItem => Boolean(x));
  if (parsed.some(x => x.itemId === itemId && x.shopId === shopId)) break;
  if (batch.length < 500) {
    feedScanComplete = true;
    break;
  }
}
const feedItem = rows.map(row => parseShopeeFeedRow({ columns: row.columns }))
  .find((x): x is ShopeeFeedItem => Boolean(x && x.itemId === itemId && x.shopId === shopId));

const result = {
  title: offer.productName ?? page.title,
  itemId,
  shopId,
  seller: offer.shopName ?? null,
  api: {
    currentPriceMin: offer.priceMin ?? null,
    currentPriceMax: offer.priceMax ?? null,
    discountPercent: offer.priceDiscountRate ?? null,
  },
  feedRowsScanned: rows.length,
  feedScanComplete,
  feedSearchLimitReached: !feedItem && !feedScanComplete,
  feed: feedItem ? {
    price: feedItem.price ?? null,
    salePrice: feedItem.sale_price ?? null,
    discountPercent: feedItem.discount_percentage ?? null,
    shopId: feedItem.shopId ?? null,
  } : null,
  audit: feedItem ? verifyShopeeFeedPrices(feedItem, {
    priceMin: offer.priceMin,
    priceMax: offer.priceMax,
    priceDiscountRate: offer.priceDiscountRate,
  }) : null,
};
console.log(JSON.stringify(result, null, 2));
if (!feedItem && feedScanComplete) {
  console.log('RESULTADO: varredura concluída; item/vendedor não localizado no Feed. Preço anterior não pode ser validado.');
} else if (!feedItem) {
  console.log('RESULTADO: item/vendedor não localizado nos primeiros 5.000 registros; a busca foi limitada e não permite concluir que o Feed não contém a oferta. Preço anterior não pode ser validado.');
} else {
  console.log('RESULTADO: auditoria calculada com Feed consultado agora e API ao vivo para o mesmo itemId + shopId.');
}
