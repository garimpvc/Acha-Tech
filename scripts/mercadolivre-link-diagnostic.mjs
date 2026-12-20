import {
  fetchMercadoLivreProductApi,
  fetchMercadoLivreProductPage,
  parseMercadoLivreProductHtml,
} from '../src/mercadolivre-product.ts';
import { resolveMercadoLivreAffiliateShortLink } from '../src/mercadolivre-short-link.ts';

const affiliateUrl = process.env.ML_AFFILIATE_URL || 'https://meli.la/2VdgeQr';
const observations = [];

function safeUrl(value) {
  try {
    const url = new URL(value);
    return { host: url.hostname, path: url.pathname };
  } catch {
    return { host: 'invalid', path: '' };
  }
}

function extractMeta(html, key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const tags = html.match(/<meta\\b[^>]*>/gi) ?? [];
  for (const tag of tags) {
    const keyMatch = tag.match(/\\b(?:property|name|itemprop)\\s*=\\s*["']([^"']+)["']/i);
    if (keyMatch?.[1]?.toLowerCase() !== key.toLowerCase()) continue;
    const value = tag.match(/\\bcontent\\s*=\\s*["']([^"']*)["']/i)?.[1];
    if (value) return value.replace(/\\s+/g, ' ').trim().slice(0, 220);
  }
  return null;
}

function summarizeHtml(html) {
  const title = html.match(/<title[^>]*>([\\s\\S]*?)<\\/title>/i)?.[1]
    ?.replace(/<[^>]+>/g, '').replace(/\\s+/g, ' ').trim().slice(0, 220) ?? null;
  const lower = html.toLowerCase();
  return {
    htmlBytes: new TextEncoder().encode(html).length,
    title,
    ogTitle: extractMeta(html, 'og:title'),
    twitterTitle: extractMeta(html, 'twitter:title'),
    productPriceMeta: extractMeta(html, 'product:price:amount'),
    hasJsonLd: /application\\/ld\\+json/i.test(html),
    hasNextData: /__NEXT_DATA__/i.test(html),
    hasPreloadedState: /__PRELOADED_STATE__|__INITIAL_STATE__/i.test(html),
    hasProductType: /"@type"\\s*:\\s*["']Product["']/i.test(html),
    hasMlbId: /MLB-?\\d{6,}/i.test(html),
    challengeSignals: {
      captcha: /captcha|hcaptcha|recaptcha/i.test(lower),
      accessDenied: /access denied|forbidden|request blocked|bloqueamos esta solicitud/i.test(lower),
      robotCheck: /verify you are human|are you a robot|sou um robô|atividade incomum/i.test(lower),
      consentWall: /cookie consent|consentimiento|aceitar todos os cookies|preferências de cookies/i.test(lower),
    },
  };
}

console.log('Diagnóstico técnico do link curto do Mercado Livre.');
console.log('Somente leitura: nenhuma chamada ao Telegram e nenhuma publicação.');
console.log('Link de afiliada:', affiliateUrl);

try {
  const resolved = await resolveMercadoLivreAffiliateShortLink(affiliateUrl, fetch);
  console.log('Link curto resolvido:', safeUrl(resolved.productUrl));

  const api = await fetchMercadoLivreProductApi(resolved.productUrl, fetch);
  console.log('Resultado da API pública:', JSON.stringify({
    hasData: Boolean(api.data),
    name: api.data?.name ?? null,
    price: api.data?.price ?? null,
    originalPrice: api.data?.originalPrice ?? null,
    imageFound: Boolean(api.data?.image),
    diagnostic: api.diagnostic,
  }));

  const observingFetch = async (url, init) => {
    const response = await fetch(url, init);
    let html = '';
    try {
      if ((response.headers.get('content-type') ?? '').includes('text/html')) {
        html = await response.clone().text();
      }
    } catch {
      // A captura é apenas diagnóstica; não interfere na resposta original.
    }
    observations.push({
      requested: safeUrl(url),
      status: response.status,
      contentType: response.headers.get('content-type'),
      contentLength: response.headers.get('content-length'),
      ...(html ? summarizeHtml(html) : {}),
    });
    return response;
  };

  let html = null;
  let htmlError = null;
  try {
    html = await fetchMercadoLivreProductPage(resolved.productUrl, observingFetch);
  } catch (error) {
    htmlError = error instanceof Error ? error.message : String(error);
  }

  let parsed = null;
  let parseError = null;
  if (html) {
    try {
      parsed = parseMercadoLivreProductHtml(html);
    } catch (error) {
      parseError = error instanceof Error ? error.message : String(error);
    }
  }

  console.log('Respostas HTTP observadas:', JSON.stringify(observations, null, 2));
  console.log('Resultado da leitura HTML:', JSON.stringify({
    fetched: Boolean(html),
    htmlError,
    parseError,
    name: parsed?.name ?? null,
    price: parsed?.price ?? null,
    originalPrice: parsed?.originalPrice ?? null,
    imageFound: Boolean(parsed?.image),
  }, null, 2));

  if (!api.data?.name && !parsed?.name) process.exitCode = 1;
} catch (error) {
  console.error('Falha ao resolver/consultar o link curto:');
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
