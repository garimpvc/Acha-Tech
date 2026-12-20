import type { MercadoLivreLinkFetch } from './mercadolivre-short-link.ts';

export interface MercadoLivreProductData {
  name: string;
  price: number | null;
  originalPrice: number | null;
  rating: number | null;
  sales: number | null;
  niche: 'infantil' | 'geral';
  image: string | null;
}

const decode = (s: string) => s
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&#x([\da-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)));

function meta(html: string, key: string): string | null {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const patterns = [
    new RegExp(`<meta[^>]+(?:property|name|itemprop)=["']${escaped}["'][^>]*content=["']([^"']+)["'][^>]*>`, 'i'),
    new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name|itemprop)=["']${escaped}["'][^>]*>`, 'i'),
  ];
  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match?.[1]) return decode(match[1]).trim();
  }
  return null;
}

function jsonLdProducts(html: string): Record<string, unknown>[] {
  const found: Record<string, unknown>[] = [];
  for (const match of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const value: unknown = JSON.parse(decode(match[1].trim()));
      const visit = (node: unknown) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) { node.forEach(visit); return; }
        const item = node as Record<string, unknown>;
        const type = item['@type'];
        if (type === 'Product' || (Array.isArray(type) && type.includes('Product'))) found.push(item);
        if (item['@graph']) visit(item['@graph']);
        if (item.mainEntity) visit(item.mainEntity);
      };
      visit(value);
    } catch { /* JSON-LD inválido: tenta os metadados públicos */ }
  }
  return found;
}

function numeric(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  if (typeof value === 'string') {
    const cleaned = value.replace(/[^\d,.]/g, '');
    const normalized = cleaned.includes(',') ? cleaned.replace(/\./g, '').replace(',', '.') : cleaned;
    const parsed = Number(normalized);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

function firstNumber(html: string, patterns: RegExp[]): number | null {
  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match?.[1]) {
      const parsed = numeric(match[1]);
      if (parsed !== null) return parsed;
    }
  }
  return null;
}

function safeProductImage(value: unknown): string | null {
  const candidate = typeof value === 'string'
    ? value
    : value && typeof value === 'object' && typeof (value as Record<string, unknown>).url === 'string'
      ? (value as Record<string, unknown>).url as string
      : null;
  if (!candidate) return null;
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'https:' || url.username || url.password ||
        (url.port && url.port !== '443') ||
        !(url.hostname === 'mlstatic.com' || url.hostname.endsWith('.mlstatic.com'))) return null;
    return url.toString();
  } catch { return null; }
}

export function inferMercadoLivreNiche(name: string): 'infantil' | 'geral' {
  const normalized = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const childTerms = [
    /\binfantil\b/, /\bcrianca(s)?\b/, /\bbebe(s)?\b/, /\bmenino\b/, /\bmenina\b/,
    /\bfralda(s)?\b/, /\bmamadeira(s)?\b/, /\bchupeta(s)?\b/, /\bbrinquedo(s)?\b/,
    /\bmaternidade\b/, /\bbody\b.*\bbebe\b/, /\broupa(s)?\b.*\bbebe\b/,
    /\bkit\b.*\bbebe\b/, /\bcadeira(s)? de alimentacao\b/, /\bpatinete\b.*\binfantil\b/,
    /\bcarrinho\b.*\b(bebe|crianca)\b/, /\bbebe conforto\b/, /\bberco\b/,
    /\bcadeirinha\b.*\bcarro\b/, /\bbanheira\b.*\bbebe\b/,
  ];
  return childTerms.some((pattern) => pattern.test(normalized)) ? 'infantil' : 'geral';
}

/** Extrai somente dados presentes na página pública; campo ausente permanece null. */
export function parseMercadoLivreProductHtml(html: string): MercadoLivreProductData {
  const products = jsonLdProducts(html);
  const product = products[0] ?? {};
  const offersRaw = product.offers;
  const offers = Array.isArray(offersRaw) ? (offersRaw[0] as Record<string, unknown> | undefined) : offersRaw as Record<string, unknown> | undefined;
  const aggregate = product.aggregateRating as Record<string, unknown> | undefined;

  const titleTag = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  const rawName = meta(html, 'og:title') ?? meta(html, 'twitter:title') ?? (typeof product.name === 'string' ? product.name : null) ?? (titleTag ? decode(titleTag.replace(/<[^>]+>/g, '')).trim() : null);
  const name = rawName?.replace(/\s*[|–-]\s*Mercado Livre.*$/i, '').replace(/\s*\|\s*MercadoLibre.*$/i, '').trim();
  if (!name || name.length < 4 || /^(mercado livre|mercadolivre)$/i.test(name)) {
    throw new Error('Não consegui identificar o nome do produto na página pública.');
  }

  const price = numeric(meta(html, 'product:price:amount') ?? meta(html, 'og:price:amount') ?? offers?.price)
    ?? firstNumber(html, [
      /"price"\\s*:\\s*\\{\\s*"amount"\\s*:\\s*"?([\\d.,]+)/i,
      /"price"\\s*:\\s*"?([\\d]+[.,]\\d{1,2})"?/i,
      /itemprop=["']price["'][^>]*content=["']([^"']+)/i,
      /content=["']([^"']+)["'][^>]*itemprop=["']price["']/i,
      /data-testid=["']price-part["'][^>]*>[\\s\\S]{0,180}?andes-money-amount__fraction[^>]*>([\\d.]+)/i,
    ]);
    const originalRaw = firstNumber(html, [
    /["'](?:original_price|originalPrice|price_before_discount|priceBeforeDiscount|price_without_discount|priceWithoutDiscount|base_price|basePrice|old_price|oldPrice)["']\\s*:\\s*["']?(\\d+(?:[.,]\\d+)?)/i,
    /(?:preço\\s+original|preço\\s+sem\\s+desconto)[^\\d]{0,50}(\\d+[.,]\\d{2})/i,
    /andes-money-amount--previous[\\s\\S]{0,300}?andes-money-amount__fraction[^>]*>([\\d.]+)/i,
  ]);
  const originalPrice = price !== null && originalRaw !== null
    ? [originalRaw, originalRaw / 100, originalRaw / 1000, originalRaw / 100000]
        .map(value => Math.round(value * 100) / 100)
        .filter(value => value > price && value <= price * 20)
        .sort((x, y) => x - y)[0] ?? null
    : null;
  const rating = numeric(meta(html, 'product:rating:average') ?? meta(html, 'rating') ?? aggregate?.ratingValue);
  const soldRaw = html.match(/["'](?:sold_quantity|soldQuantity|sales|total_sold)["']\s*:\s*["']?(\d+)/i)?.[1];
  const soldLabel = html.match(/([\d.,]+)\s*(mil|milhão|milhões)?\s+vendidos/i);
  const salesLabelNumber = soldLabel
    ? (soldLabel[1].includes(',')
      ? Number(soldLabel[1].replace(/\./g, '').replace(',', '.'))
      : soldLabel[1].includes('.') && !/\.\d{3}$/.test(soldLabel[1])
        ? Number(soldLabel[1])
        : Number(soldLabel[1].replace(/\./g, '')))
    : null;
  const salesMultiplier = /^milh/i.test(soldLabel?.[2] ?? '') ? 1_000_000 : /^mil/i.test(soldLabel?.[2] ?? '') ? 1000 : 1;
  const sales = soldRaw
    ? Number(soldRaw)
    : salesLabelNumber !== null && Number.isFinite(salesLabelNumber)
      ? Math.round(salesLabelNumber * salesMultiplier)
      : null;
  const rawImage = meta(html, 'og:image') ?? product.image;
  const image = safeProductImage(Array.isArray(rawImage) ? rawImage[0] : rawImage);
  return {
    name,
    price,
    originalPrice: price !== null && originalPrice !== null && originalPrice > price ? originalPrice : null,
    rating: rating !== null && rating <= 5 ? rating : null,
    sales,
    niche: inferMercadoLivreNiche(name),
    image,
  };
}

const allowed = (url: URL) => url.protocol === 'https:' &&
  (!url.port || url.port === '443') &&
  (url.hostname === 'mercadolivre.com.br' || url.hostname.endsWith('.mercadolivre.com.br'));

export async function fetchMercadoLivreProductPage(
  productUrl: string,
  fetcher: MercadoLivreLinkFetch = fetch,
): Promise<string> {
  let current = new URL(productUrl);
  for (let hop = 0; hop <= 3; hop++) {
    if (!allowed(current) || current.username || current.password) {
      throw new Error('A página tentou sair dos domínios oficiais do Mercado Livre.');
    }
    const response = await fetcher(current.toString(), {
      method: 'GET',
      redirect: 'manual',
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; GarimpeiPraVoce/1.0)', 'accept-language': 'pt-BR,pt;q=0.9' },
      signal: AbortSignal.timeout(12000),
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      if (!location || hop === 3) throw new Error('A página do produto excedeu os redirecionamentos permitidos.');
      current = new URL(location, current);
      continue;
    }
    if (!response.ok) throw new Error(`Não consegui carregar a página do produto (HTTP ${response.status}).`);
    const type = response.headers.get('content-type') ?? '';
    if (type && !type.includes('text/html')) throw new Error('O endereço não retornou uma página de produto em HTML.');
    const length = Number(response.headers.get('content-length') ?? 0);
    if (length > 1_500_000) throw new Error('A página do produto é grande demais para processar com segurança.');
    return (await response.text()).slice(0, 1_500_000);
  }
  throw new Error('Não consegui abrir a página do produto.');
}
