import { mkdir, writeFile } from 'node:fs/promises';
import { ShopeeClient } from '../src/shopee.ts';
import { downloadImage, renderCard } from '../src/card.ts';
import { parseShopeeFeedRow } from '../src/shopee-feed-scan.ts';
import { enrichShopee } from '../src/shopeelink.ts';
import { verifyShopeeFeedPrices, verifyShopeeLiveOfferDiscount, verifyShopeeProductPagePrice } from '../src/shopee-feed-pricing.ts';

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

// Execução de diagnóstico pontual após a correção do parser de identidade do Feed.
console.log('1/4 Credenciais presentes (valores ocultos). Consultando a primeira página do feed...');
const query = `query { sample: getItemFeedData(datafeedId: ${JSON.stringify(process.env.SHOPEE_FEED_ID)}, offset: 0, limit: 500) { rows { columns updateType } } }`;
const data = await client.gql<{ sample?: { rows?: { columns: string }[] } }>(query);
const rows = data.sample?.rows;
if (!Array.isArray(rows)) throw new Error('A Shopee não devolveu a lista de linhas do feed.');
console.log(`2/4 Feed acessível: ${rows.length} linha(s) recebida(s) na primeira página.`);

const seen = new Set<string>();
const candidates = rows
  .map((row) => parseShopeeFeedRow({ columns: row.columns }))
  .filter((item): item is NonNullable<typeof item> => Boolean(item?.shopId && item.itemId))
  .filter((item) => {
    const key = `${item.itemId}:${item.shopId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  })
  .slice(0, 5);

if (!candidates.length) {
  console.log('3/4 Nenhum produto com itemId e shopId verificáveis nesta página. Preço anterior e desconto permanecem ocultos.');
  console.log('4/4 Prévia encerrada sem publicação.');
  process.exit(0);
}

let matched = 0;
let verified = 0;
let hidden = 0;
let sellerMismatchChecks = 0;
let apiErrors = 0;
let cardGenerated = false;
let pageFallbackAttempted = false;
let pageFallbackVerified = false;

const matchesFeedSeller = (
  offer: { itemId?: string | number; shopId?: string | number },
  expected: { itemId: string; shopId: string },
) => String(offer.itemId ?? '') === expected.itemId
  && String(offer.shopId ?? '') === expected.shopId;

for (let index = 0; index < candidates.length; index++) {
  const item = candidates[index];
  console.log(`3/4 Consultando candidato ${index + 1}/${candidates.length} (itemId ${item.itemId})...`);
  try {
    const offers = await client.productOffers({ itemId: item.itemId, page: 1, limit: 50 });
    const live = offers.find((offer) => matchesFeedSeller(offer, item));

    // Controle negativo local: mesmo item com shopId alterado deve ser rejeitado.
    const syntheticWrongSeller = {
      itemId: item.itemId,
      shopId: `${item.shopId}__mismatch`,
    };
    if (matchesFeedSeller(syntheticWrongSeller, item)) {
      throw new Error('Falha no controle negativo de vendedor divergente.');
    }
    sellerMismatchChecks++;

    if (!live) {
      hidden++;
      console.log(`VENDEDOR NÃO CONFIRMADO: itemId ${item.itemId}; preço anterior e desconto ocultos.`);
      continue;
    }
    matched++;

    // Reaproveita a mesma resposta da API exata: simula Feed ausente sem fazer
    // uma segunda consulta GraphQL e verifica a recuperação do preço na página.
    if (!pageFallbackAttempted) {
      const liveVerification = verifyShopeeLiveOfferDiscount({
        priceMin: live.priceMin,
        priceMax: live.priceMax,
        priceDiscountRate: live.priceDiscountRate,
      });
      const singlePrice = Number.isFinite(Number(live.priceMin))
        && Number.isFinite(Number(live.priceMax))
        && Math.abs(Number(live.priceMax) - Number(live.priceMin)) <= 0.01;
      if (liveVerification.verified
        && liveVerification.reason === 'verified-live-api-rate'
        && liveVerification.discount >= 5
        && singlePrice
        && live.productLink) {
        pageFallbackAttempted = true;
        const page = await enrichShopee(live.productLink, fetch, liveVerification.currentPrice, liveVerification.discount);
        const pageResult = verifyShopeeProductPagePrice(
          liveVerification.currentPrice, page.originalPrice, liveVerification.discount, false,
        );
        pageFallbackVerified = pageResult.verified && pageResult.originalPrice !== null;
        console.log(`FALLBACK PÁGINA OFICIAL: itemId ${item.itemId}; HTTP=${page.pageStatus ?? 'sem resposta'}; HTML=${page.htmlLength}; preço anterior extraído=${page.originalPrice ?? 'não'}; validação=${pageResult.reason}; resultado=${pageFallbackVerified ? 'APROVADO' : 'NÃO APROVADO'}; erro=${page.pageError ?? 'nenhum'}.`);
        if (page.priceKeySamples.length) console.log(`CAMPOS DE PREÇO NA PÁGINA: ${page.priceKeySamples.join(' | ')}`);
        if (page.currencySamples.length) console.log(`VALORES MONETÁRIOS NA PÁGINA: ${page.currencySamples.join(' | ')}`);
        console.log(`API OFICIAL DO PRODUTO: HTTP=${page.detailApiStatus ?? 'não chamada'}; erro=${page.detailApiError ?? 'nenhum'}.`);
      }
    }

    const result = verifyShopeeFeedPrices(
      {
        price: item.price,
        sale_price: item.sale_price,
        discount_percentage: item.discount_percentage,
        model_ids: item.model_ids,
        model_names: item.model_names,
      },
      {
        priceMin: live.priceMin,
        priceMax: live.priceMax,
        priceDiscountRate: live.priceDiscountRate,
      },
    );

    if (result.verified && result.originalPrice !== null && result.discount > 0) {
      verified++;
      console.log(`PRÉVIA VERIFICADA: itemId ${item.itemId}; de R$ ${result.originalPrice.toFixed(2)} por R$ ${result.currentPrice.toFixed(2)} — desconto oficial Shopee: ${result.discount}%.`);
      if (!cardGenerated) {
        const image = await downloadImage(live.imageUrl ?? null);
        const card = await renderCard({
          brand: 'Garimpei pra Você',
          brandColor: '#7C3AED',
          name: live.productName?.trim() || `Produto Shopee ${item.itemId}`,
          price: result.currentPrice,
          originalPrice: result.originalPrice,
          discount: result.discount,
          rating: live.ratingStar == null ? null : Number(live.ratingStar),
          sales: live.sales == null ? undefined : Number(live.sales),
          image,
        });
        await mkdir('artifacts', { recursive: true });
        await writeFile('artifacts/preview-shopee-card.jpg', card);
        cardGenerated = true;
        console.log(`ARTE REAL GERADA: artifacts/preview-shopee-card.jpg; imagem do produto ${image ? 'carregada' : 'indisponível (espaço neutro)'}.`);
      }
    } else {
      hidden++;
      console.log(`PREÇO ANTERIOR OCULTO: itemId ${item.itemId}; motivo: ${result.reason}; preço atual consultado: R$ ${result.currentPrice.toFixed(2)}.`);
    }
  } catch (error) {
    apiErrors++;
    const errorCode = typeof error === 'object' && error !== null && 'code' in error
      ? Number(error.code)
      : null;
    if (errorCode === 10030) {
      hidden += candidates.length - index;
      console.log(`LIMITE DA API SHOPEE ATINGIDO no candidato ${index + 1}; interrompendo as consultas restantes para preservar a cota. Preços não verificados permanecem ocultos.`);
      break;
    }
    hidden++;
    console.log(`CONSULTA INDISPONÍVEL: itemId ${item.itemId}; preço anterior e desconto permanecem ocultos.`);
  }
}

console.log('4/4 RESUMO DA PRÉVIA (somente leitura):');
console.log(`Candidatos testados: ${candidates.length}; vendedores confirmados: ${matched}; prévias verificadas: ${verified}; preços anteriores ocultos: ${hidden}; controles de vendedor divergente aprovados: ${sellerMismatchChecks}; falhas de consulta: ${apiErrors}; fallback de página tentado: ${pageFallbackAttempted ? 'sim' : 'não'}; fallback de página validado: ${pageFallbackVerified ? 'sim' : 'não'}; arte gerada: ${cardGenerated ? 'sim' : 'não'}.`);
console.log('Nenhuma mensagem foi publicada e nenhum estado do bot foi alterado.');
if (!pageFallbackVerified) {
  console.warn('AVISO: o fallback da página oficial não pôde ser comprovado nesta execução (a Shopee pode bloquear a consulta pública). Preços anteriores sem confirmação continuam ocultos; nenhuma publicação foi feita.');
}
if (verified === 0 && !pageFallbackVerified) {
  throw new Error('Nenhuma prévia com preço anterior foi comprovada por Feed/API ou página oficial. Consulte o log; nenhuma publicação foi feita.');
}
