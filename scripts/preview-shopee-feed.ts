import { ShopeeClient } from '../src/shopee.ts';
import { parseShopeeFeedRow } from '../src/shopee-feed-scan.ts';
import { verifyShopeeFeedPrices } from '../src/shopee-feed-pricing.ts';

const required = ['SHOPEE_APP_ID', 'SHOPEE_SECRET', 'SHOPEE_FEED_ID'] as const;
for (const name of required) {
  if (!process.env[name]?.trim()) {
    console.error(`CONFIGURAÇÃO AUSENTE: ${name}. Nenhum dado foi publicado.`);
    process.exit(1);
  }
}

const client = new ShopeeClient(
  process.env.SHOPEE_APP_ID!,
  process.env.SHOPEE_SECRET!,
);

console.log('1/3 Credenciais presentes (valores ocultos). Consultando a primeira página do feed...');
const query = `query { sample: getItemFeedData(datafeedId: ${JSON.stringify(process.env.SHOPEE_FEED_ID)}, offset: 0, limit: 500) { rows { columns updateType } } }`;
const data = await client.gql<{ sample?: { rows?: { columns: string }[] } }>(query);
const rows = data.sample?.rows;
if (!Array.isArray(rows)) throw new Error('A Shopee não devolveu a lista de linhas do feed.');
console.log(`2/3 Feed acessível: ${rows.length} linha(s) recebida(s) na primeira página.`);

const candidates = rows
  .map((row) => parseShopeeFeedRow({ columns: row.columns }))
  .filter((item) => item?.shopId && item.itemId)
  .slice(0, 5);

if (!candidates.length) {
  console.log('3/3 O feed respondeu, mas esta página não trouxe produto com itemId e shopId verificáveis. Prévia de preço indisponível; nenhum desconto será exibido.');
  process.exit(0);
}

for (const item of candidates) {
  const offers = await client.productOffers({ itemId: item!.itemId, page: 1, limit: 50 });
  const live = offers.find((offer) =>
    String(offer.itemId) === item!.itemId && String(offer.shopId ?? '') === item!.shopId,
  );
  if (!live) continue;

  const verified = verifyShopeeFeedPrices(
    {
      price: item!.price,
      sale_price: item!.sale_price,
      discount_percentage: item!.discount_percentage,
      model_ids: item!.model_ids,
      model_names: item!.model_names,
    },
    {
      priceMin: live.priceMin,
      priceMax: live.priceMax,
      priceDiscountRate: live.priceDiscountRate,
    },
  );

  console.log(`3/3 Produto de teste: itemId ${item!.itemId}; vendedor correspondente confirmado.`);
  if (verified.verified && verified.originalPrice !== null && verified.discount > 0) {
    console.log(`PRÉVIA VERIFICADA: de R$ ${verified.originalPrice.toFixed(2)} por R$ ${verified.currentPrice.toFixed(2)} — desconto oficial Shopee: ${verified.discount}%.`);
  } else {
    console.log(`PREÇO ANTERIOR OCULTO: a verificação não confirmou o desconto (${verified.reason}). Preço atual consultado: R$ ${verified.currentPrice.toFixed(2)}.`);
  }
  process.exit(0);
}

console.log('3/3 O feed foi lido, mas não houve correspondência ao vivo para os vendedores dos primeiros produtos testados. Preço anterior e desconto permanecem ocultos; nenhum dado foi publicado.');
