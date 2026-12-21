import { ShopeeClient } from '../src/shopee.js';

const appId = process.env.SHOPEE_APP_ID;
const secret = process.env.SHOPEE_SECRET;
if (!appId || !secret) throw new Error('Credenciais Shopee ausentes.');
const client = new ShopeeClient(appId, secret);

// Twelve examples from the completed 10k FULL feed scan.
// This checks the feed's current sale price and discount against ProductOfferV2.
const items = [
  { itemId: '8248020991', feedPrice: 39.99, salePrice: 9.25, discount: 77 },
  { itemId: '8581428949', feedPrice: 24.50, salePrice: 22.90, discount: 7 },
  { itemId: '3478040069', feedPrice: 72.90, salePrice: 70.90, discount: 3 },
  { itemId: '8943406239', feedPrice: 99.99, salePrice: 76.99, discount: 23 },
  { itemId: '10534949484', feedPrice: 99.90, salePrice: 69.90, discount: 30 },
  { itemId: '12677925105', feedPrice: 924.98, salePrice: 849.90, discount: 8 },
  { itemId: '18499393338', feedPrice: 79.90, salePrice: 52.90, discount: 34 },
  { itemId: '18598291422', feedPrice: 33.90, salePrice: 22.99, discount: 32 },
  { itemId: '19197633814', feedPrice: 199.90, salePrice: 96.99, discount: 51 },
  { itemId: '19399595099', feedPrice: 59.98, salePrice: 53.99, discount: 10 },
  { itemId: '19898970173', feedPrice: 149.90, salePrice: 123.90, discount: 17 },
  { itemId: '19998019101', feedPrice: 125.00, salePrice: 118.90, discount: 5 },
];

const close = (a: unknown, b: number) => {
  const value = typeof a === 'number' ? a : typeof a === 'string' ? Number(a) : NaN;
  return Number.isFinite(value) && Math.abs(value - b) < 0.011;
};

async function main() {
  const results = [];
  for (const item of items) {
    try {
      const offers = await client.productOffers({ itemId: item.itemId, limit: 1 });
      const offer = offers.find(x => String(x.itemId) === item.itemId);
      results.push({
        itemId: item.itemId,
        feed: { referencePrice: item.feedPrice, salePrice: item.salePrice, discount: item.discount },
        productOfferV2: offer ? {
          itemId: offer.itemId ?? null,
          productName: offer.productName ?? null,
          priceMin: offer.priceMin ?? null,
          priceMax: offer.priceMax ?? null,
          priceDiscountRate: offer.priceDiscountRate ?? null,
        } : null,
        sameItem: Boolean(offer),
        currentPriceMatches: Boolean(offer && close(offer.priceMin, item.salePrice)),
        discountMatches: Boolean(offer && Number(offer.priceDiscountRate) === item.discount),
      });
    } catch (error) {
      results.push({ itemId: item.itemId, error: error instanceof Error ? error.message : String(error) });
    }
  }
  const valid = results.filter(x => 'sameItem' in x && x.sameItem);
  console.log(JSON.stringify({
    ok: true,
    tested: items.length,
    foundSameItem: valid.length,
    currentPriceMatches: results.filter(x => 'currentPriceMatches' in x && x.currentPriceMatches).length,
    discountMatches: results.filter(x => 'discountMatches' in x && x.discountMatches).length,
    results,
    note: 'Somente 12 consultas individuais de leitura à ProductOfferV2, cruzadas com exemplos do feed FULL. Sem gravação, publicação ou alteração da produção.'
  }, null, 2));
}
main().catch(error => {
  console.error(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }));
  process.exit(1);
});
