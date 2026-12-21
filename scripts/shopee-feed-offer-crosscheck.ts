import { ShopeeClient } from '../src/shopee.js';

const appId = process.env.SHOPEE_APP_ID;
const secret = process.env.SHOPEE_SECRET;
if (!appId || !secret) throw new Error('Credenciais Shopee ausentes.');

const client = new ShopeeClient(appId, secret);
const items = [
  { itemId: '8248020991', feedPrice: 39.99, feedSalePrice: 9.25, feedDiscount: 77 },
  { itemId: '8581428949', feedPrice: 24.50, feedSalePrice: 22.90, feedDiscount: 7 },
  { itemId: '3478040069', feedPrice: 72.90, feedSalePrice: 70.90, feedDiscount: 3 },
];

// Cross-check bounded to the three sample item IDs; no catalog-wide scan.\nasync function main() {
  const results = [];
  for (const item of items) {
    try {
      const offers = await client.productOffers({ itemId: item.itemId, limit: 1 });
      const offer = offers[0];
      results.push({
        itemId: item.itemId,
        feed: {
          price: item.feedPrice,
          sale_price: item.feedSalePrice,
          discount_percentage: item.feedDiscount,
        },
        productOfferV2: offer ? {
          itemId: offer.itemId ?? null,
          productName: offer.productName ?? null,
          priceMin: offer.priceMin ?? null,
          priceMax: offer.priceMax ?? null,
          priceDiscountRate: offer.priceDiscountRate ?? null,
        } : null,
        matchedItem: Boolean(offer && String(offer.itemId) === item.itemId),
      });
    } catch (error) {
      results.push({ itemId: item.itemId, error: error instanceof Error ? error.message : String(error) });
    }
  }
  console.log(JSON.stringify({
    ok: true,
    results,
    note: 'Consulta somente de leitura de três IDs já presentes na amostra do feed. Não publica, gera links, altera produção ou faz deploy.'
  }, null, 2));
}
main().catch((error) => {
  console.error(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }));
  process.exit(1);
});
