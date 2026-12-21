import { enrichShopee } from '../src/shopeelink.ts';

// Teste somente de leitura: não chama Telegram, não cria link afiliado e não publica.
const productUrl = 'https://s.shopee.com.br/AUwOY6Z7X1';
const referenceCurrentPrice = 15.50;
const referenceOriginalPrice = 34.90;

function snippetsAround(html: string, pattern: RegExp, limit = 6): string[] {
  const found: string[] = [];
  pattern.lastIndex = 0;
  for (const match of html.matchAll(pattern)) {
    const index = match.index ?? 0;
    found.push(html.slice(Math.max(0, index - 180), Math.min(html.length, index + 300))
      .replace(/\s+/g, ' ')
      .slice(0, 480));
    if (found.length >= limit) break;
  }
  return found;
}

function selectedMetaTags(html: string): string[] {
  const tags = html.match(/<meta\b[^>]*>/gi) ?? [];
  return tags.filter((tag) => /og:title|og:description|og:image|product:price|price:amount|twitter:title|description/i.test(tag))
    .slice(0, 15)
    .map((tag) => tag.slice(0, 500));
}

console.log('Teste técnico de preço Shopee (somente leitura)');
console.log('Produto:', productUrl);
console.log('Referência histórica (não validada nesta execução): R$ 34,90; atual: R$ 15,50');

const response = await fetch(productUrl, {
  redirect: 'follow',
  headers: {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36',
    'Accept-Language': 'pt-BR,pt;q=0.9',
  },
});
const html = await response.clone().text();

console.log('HTTP:', JSON.stringify({
  status: response.status,
  ok: response.ok,
  finalUrl: response.url,
  contentType: response.headers.get('content-type'),
  htmlLength: html.length,
}, null, 2));

if (!response.ok) {
  throw new Error(`A Shopee não entregou a página do produto (HTTP ${response.status}).`);
}

const titleTag = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/\s+/g, ' ').slice(0, 300) ?? null;
console.log('TITLE:', titleTag);
console.log('META selecionadas:', JSON.stringify(selectedMetaTags(html), null, 2));

const jsonLd = [...html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)]
  .slice(0, 4)
  .map((m) => (m[1] ?? '').replace(/\s+/g, ' ').slice(0, 1200));
console.log('JSON-LD (amostra):', JSON.stringify(jsonLd, null, 2));

const scriptTags = [...html.matchAll(/<script\b[^>]*>/gi)]
  .slice(0, 30)
  .map((m) => m[0].slice(0, 300));
console.log('SCRIPT tags (amostra):', JSON.stringify(scriptTags, null, 2));

const priceContexts = snippetsAround(html, /price|preco|preço|discount|original|salePrice|listPrice/gi, 10);
console.log('Contextos de palavras relacionadas a preço (amostra limitada):', JSON.stringify(priceContexts, null, 2));

const knownValueContexts = snippetsAround(html, /3490|1550|34\.90|15\.50|34,90|15,50/g, 8);
console.log('Contextos dos valores de referência (amostra):', JSON.stringify(knownValueContexts, null, 2));

const priceFieldContexts = snippetsAround(
  html,
  /(?:price_before_discount|priceBeforeDiscount|original_price|originalPrice|price|salePrice|listPrice)/gi,
  12,
);
console.log('Contextos de campos de preço (amostra):', JSON.stringify(priceFieldContexts, null, 2));

const result = await enrichShopee(productUrl, async () => response.clone(), referenceCurrentPrice, 56);
console.log('Resultado do extrator atual:', JSON.stringify({
  title: result.title,
  currentPriceFromPage: result.price,
  originalPriceFromPage: result.originalPrice,
  itemId: result.itemId,
}, null, 2));

if (result.originalPrice === null) {
  throw new Error('Diagnóstico concluído: página acessível, mas preço anterior ainda não foi reconhecido pelo extrator atual.');
}
if (result.originalPrice <= referenceCurrentPrice) {
  throw new Error('O preço anterior extraído não é maior que o preço atual de referência; não é seguro montar a oferta.');
}

const discount = Math.round((1 - referenceCurrentPrice / result.originalPrice) * 100);
console.log(`Prévia técnica: De R$ ${result.originalPrice.toFixed(2)} por R$ ${referenceCurrentPrice.toFixed(2)} (${discount}% OFF)`);
if (Math.abs(result.originalPrice - referenceOriginalPrice) > 0.02) {
  console.warn('ATENÇÃO: preço extraído difere da referência histórica. Não publicar sem conferência independente.');
}
