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
  .replace(/\\u002F/gi, '/').replace(/\\u003C/gi, '<').replace(/\\u003E/gi, '>')
  .replace(/\\\//g, '/').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&#x([\da-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)));

function attributes(tag: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const match of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
    result[match[1].toLowerCase()] = decode(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return result;
}

function meta(html: string, key: string): string | null {
  const wanted = key.toLowerCase();
  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = attributes(match[0]);
    if ([attrs.property, attrs.name, attrs.itemprop].some(value => value?.toLowerCase() === wanted) && attrs.content) {
      return attrs.content.trim();
    }
  }
  return null;
}

function parsedJsonScripts(html: string): unknown[] {
  const values: unknown[] = [];
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const attrs = attributes('<script ' + match[1] + '>');
    const type = (attrs.type ?? '').toLowerCase();
    const body = decode(match[2].trim());
    if (type.includes('json') || /(?:__PRELOADED_STATE__|__INITIAL_STATE__|__NEXT_DATA__)\s*=/.test(body)) {
      const start = body.indexOf('{');
      const end = body.lastIndexOf('}');
      if (start >= 0 && end > start) {
        try { values.push(JSON.parse(body.slice(start, end + 1))); } catch { /* tenta outros blocos */ }
      }
    }
  }
  return values;
}

function collectObjects(node: unknown, found: Record<string, unknown>[] = []): Record<string, unknown>[] {
  if (!node || typeof node !== 'object') return found;
  if (Array.isArray(node)) {
    for (const child of node) collectObjects(child, found);
    return found;
  }
  const item = node as Record<string, unknown>;
  found.push(item);
  for (const child of Object.values(item)) collectObjects(child, found);
  return found;
}

function jsonLdProducts(html: string): Record<string, unknown>[] {
  const found: Record<string, unknown>[] = [];
  for (const root of parsedJsonScripts(html)) {
    for (const item of collectObjects(root, [])) {
      const type = item['@type'];
      if (type === 'Product' || (Array.isArray(type) && type.includes('Product'))) found.push(item);
    }
  }
  return found;
}

function numeric(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(/[^\d,.]/g, '');
  if (!cleaned) return null;
  let normalized = cleaned;
  if (cleaned.includes(',') && cleaned.includes('.')) {
    normalized = cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')
      ? cleaned.replace(/\./g, '').replace(',', '.')
      : cleaned.replace(/,/g, '');
  } else if (cleaned.includes(',')) {
    normalized = cleaned.replace(/\./g, '').replace(',', '.');
  } else if (/^\d{1,3}(?:\.\d{3})+$/.test(cleaned)) {
    normalized = cleaned.replace(/\./g, '');
  }
  const parsed = Number(normalized);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function nestedNumber(value: unknown): number | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const item = value as Record<string, unknown>;
    for (const key of ['amount', 'value', 'number', 'price']) {
      const result = numeric(item[key]);
      if (result !== null) return result;
    }
  }
  return numeric(value);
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

/** Lê valores associados a componentes visuais identificados por uma classe específica. */
function moneyAmountFromClass(html: string, classPattern: RegExp): number | null {
  for (const match of html.matchAll(/<[a-z][\w:-]*\b[^>]*>/gi)) {
    const attrs = attributes(match[0]);
    if (!classPattern.test(attrs.class ?? '')) continue;
    const offset = match.index ?? 0;
    const fragment = html.slice(offset, offset + 1600);
    const fraction = fragment.match(/class=["'][^"']*andes-money-amount__fraction[^"']*["'][^>]*>([\d.]+)<\/span>/i)?.[1];
    if (!fraction) continue;
    const cents = fragment.match(/class=["'][^"']*andes-money-amount__cents[^"']*["'][^>]*>(\d{1,2})<\/span>/i)?.[1];
    const amount = numeric(fraction + (cents ? ',' + cents : ''));
    if (amount !== null) return amount;
  }
  return null;
}

/** Aceita somente valores numéricos plausíveis de nota, nunca contagem de avaliações. */
function validRating(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value :
    typeof value === 'string' ? Number(value.trim().replace(',', '.')) : NaN;
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 5 ? parsed : null;
}

/** Procura campos de nota explícitos nos estados JSON embutidos na página social. */
function ratingFromJson(html: string): number | null {
  const keys = ['ratingValue', 'rating_average', 'ratingAverage', 'average_rating',
    'averageRating', 'average_rating_value', 'averageRatingValue'];
  for (const root of parsedJsonScripts(html)) {
    for (const item of collectObjects(root, [])) {
      for (const key of keys) {
        const value = validRating(item[key]);
        if (value !== null) return value;
      }
      const rating = item.rating ?? item.aggregateRating ?? item.reviewRating;
      if (rating && typeof rating === 'object' && !Array.isArray(rating)) {
        const nested = rating as Record<string, unknown>;
        for (const key of ['average', 'value', 'ratingValue', 'rating_average', 'ratingAverage', 'stars']) {
          const value = validRating(nested[key]);
          if (value !== null) return value;
        }
      } else {
        const value = validRating(rating);
        if (value !== null) return value;
      }
    }
  }
  return null;
}

/** Lê notas em componentes, atributos acessíveis e microdados, sem confundir contagem de reviews. */
function ratingFromHtmlClass(html: string): number | null {
  const marker = /(?:rating|review.*average|average.*review|stars|nota)/i;
  for (const match of html.matchAll(/<[a-z][\w:-]*\b[^>]*>/gi)) {
    const attrs = attributes(match[0]);
    const markerText = [attrs.class, attrs.id, attrs.itemprop, attrs['data-testid'],
      attrs['data-rating'], attrs['aria-label'], attrs.title].filter(Boolean).join(' ');
    if (!marker.test(markerText)) continue;
    const direct = validRating(attrs.content ?? attrs['data-rating']);
    if (direct !== null) return direct;
    const offset = match.index ?? 0;
    const fragment = decode(html.slice(offset, offset + 600).replace(/<[^>]*>/g, ' '));
    const contextual = fragment.match(/(?:avalia(?:ç|c)[ãa]o|nota|rating|estrelas?)\s*[:\-]?\s*([0-5](?:[.,]\d{1,2})?)/i)?.[1] ??
      fragment.match(/([0-5](?:[.,]\d{1,2})?)\s*(?:de|\/)\s*5(?:\s|$)/i)?.[1];
    const parsed = validRating(contextual);
    if (parsed !== null) return parsed;
    const plain = fragment.match(/(?:^|\s)([0-5](?:[.,]\d{1,2})?)(?=\s|$)/)?.[1];
    const plainRating = validRating(plain);
    if (plainRating !== null) return plainRating;
  }
  for (const match of html.matchAll(/(?:aria-label|title)=["']([^"']+)["']/gi)) {
    if (!/(?:rating|avalia(?:ç|c)[ãa]o|nota|estrelas?)/i.test(match[1])) continue;
    const value = match[1].match(/([0-5](?:[.,]\d{1,2})?)/)?.[1];
    const parsed = validRating(value);
    if (parsed !== null) return parsed;
  }
  return null;
}
function safeProductImage(value: unknown): string | null {
  const candidate = typeof value === 'string'
    ? value
    : value && typeof value === 'object'
      ? String((value as Record<string, unknown>).secure_url ?? (value as Record<string, unknown>).url ??
          (value as Record<string, unknown>).src ?? (value as Record<string, unknown>).original ?? '')
      : null;
  if (!candidate) return null;
  try {
    const url = new URL(candidate.startsWith('//') ? 'https:' + candidate : candidate);
    if (url.protocol === 'http:' && (url.hostname === 'mlstatic.com' || url.hostname.endsWith('.mlstatic.com'))) {
      url.protocol = 'https:';
    }
    if (url.protocol !== 'https:' || url.username || url.password ||
        (url.port && url.port !== '443') ||
        !(url.hostname === 'mlstatic.com' || url.hostname.endsWith('.mlstatic.com'))) return null;
    // Imagens genéricas podem estar hospedadas no mesmo CDN do Mercado Livre.
    // Não tratar logos, ícones, banners ou placeholders como foto do anúncio.
    const path = decodeURIComponent(url.pathname).toLowerCase();
    if (/(?:^|[\/_-])(logo|icon|favicon|avatar|banner|placeholder|no[-_]?image|sprite)(?:[\/_-]|\.)/.test(path)) return null;
    return url.toString();
  } catch { return null; }
}

function productImageFromObject(product: Record<string, unknown>): string | null {
  const direct = [product.image, product.images, product.pictures, product.thumbnail, product.secure_thumbnail];
  for (const value of direct) {
    const list = Array.isArray(value) ? value : [value];
    for (const entry of list) {
      const image = safeProductImage(entry);
      if (image) return image;
      if (entry && typeof entry === 'object') {
        const nested = entry as Record<string, unknown>;
        for (const key of ['secure_url', 'url', 'src', 'original', 'max_size']) {
          const candidate = safeProductImage(nested[key]);
          if (candidate) return candidate;
        }
      }
    }
  }
  return null;
}

function productTextTerms(value: string): string[] {
  const ignored = new Set(['com', 'para', 'por', 'sem', 'uma', 'uns', 'das', 'dos', 'the', 'and']);
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .split(/[^a-z0-9]+/).filter(term => term.length >= 3 && !ignored.has(term));
}

function belongsToProduct(candidate: string, productName: string): boolean {
  const expected = [...new Set(productTextTerms(productName))];
  const actual = new Set(productTextTerms(candidate));
  if (!expected.length) return false;
  const matches = expected.filter(term => actual.has(term)).length;
  return matches >= Math.min(2, expected.length);
}

/** Só aceita foto HTML cujo texto acessível identifique o mesmo produto.
 * Metadados sociais (og:image/twitter:image) são deliberadamente ignorados:
 * páginas de compartilhamento podem apontar para banners do Meli+ ou campanhas.
 */
function productImageFromHtml(html: string, productName: string): string | null {
  const normalized = decode(html)
    .replace(/\\u0026/gi, '&')
    .replace(/\\x2f/gi, '/');
  for (const match of normalized.matchAll(/<(?:img|source)\b[^>]*>/gi)) {
    const attrs = attributes(match[0]);
    const label = [attrs.alt, attrs.title, attrs['aria-label']].filter(Boolean).join(' ');
    if (!label || /logo|ícone|icone|banner|avatar|placeholder|meli\s*\+|mercado\s*livre/i.test(label) ||
        !belongsToProduct(label, productName)) continue;
    for (const key of ['data-src', 'data-original', 'data-lazy-src', 'data-zoom', 'data-image', 'src']) {
      const image = safeProductImage(attrs[key]);
      if (image) return image;
    }
    if (attrs.srcset) {
      for (const entry of attrs.srcset.split(',')) {
        const image = safeProductImage(entry.trim().split(/\s+/)[0]);
        if (image) return image;
      }
    }
  }
  return null;
}

function findProductObjects(html: string): Record<string, unknown>[] {
  const candidates: Record<string, unknown>[] = [];
  for (const root of parsedJsonScripts(html)) {
    for (const item of collectObjects(root, [])) {
      const type = item['@type'];
      const id = [item.id, item.item_id, item.itemId, item.catalog_product_id]
        .find(value => typeof value === 'string' && /^MLB-?\d{6,}$/i.test(value));
      const productUrl = [item.permalink, item.url, item.link, item.href]
        .find(value => typeof value === 'string' && /mercadolivre\.com\.br/i.test(value) &&
          /MLB-?\d{6,}/i.test(value));
      const hasProductData = item.price !== undefined || item.pictures !== undefined ||
        item.thumbnail !== undefined || item.image !== undefined || item.secure_thumbnail !== undefined;
      // Páginas sociais/listas do Mercado Livre podem embutir os cards como
      // objetos simples (sem @type Product e, às vezes, com item_id/permalink).
      // Só aceitar objetos com identificador ou URL oficial de anúncio e sinais
      // concretos de produto evita confundir recomendações/textos genéricos.
      const looksLikeProduct = type === 'Product' ||
        (Array.isArray(type) && type.includes('Product')) ||
        (typeof (item.title ?? item.name) === 'string' && hasProductData &&
          (id !== undefined || productUrl !== undefined || item.price !== undefined));
      if (looksLikeProduct) candidates.push(item);
    }
  }
  return candidates;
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

/** Remove um preço promocional que alguns títulos/metadados acrescentam ao final do nome. */
function cleanProductTitle(value: string): { name: string; trailingPrice: number | null } {
  const match = value.match(/\s*(?:[-–—|:]\s*)?R\$\s*((?:\d{1,3}(?:\.\d{3})*|\d+)(?:[,.]\d{2})?)\s*$/i);
  if (!match || match.index === undefined) return { name: value.trim(), trailingPrice: null };
  const name = value.slice(0, match.index).trim();
  const trailingPrice = numeric(match[1]);
  return name.length >= 4 && trailingPrice !== null
    ? { name, trailingPrice }
    : { name: value.trim(), trailingPrice: null };
}

/** Extrai dados estruturados e metadados presentes no HTML público do anúncio. */
export function parseMercadoLivreProductHtml(html: string): MercadoLivreProductData {
  const products = jsonLdProducts(html);
  const product = products[0] ?? {};
  const offersRaw = product.offers;
  const offers = Array.isArray(offersRaw) ? (offersRaw[0] as Record<string, unknown> | undefined) : offersRaw as Record<string, unknown> | undefined;
  const aggregate = product.aggregateRating as Record<string, unknown> | undefined;
  const titleTag = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  const stateProducts = findProductObjects(html);
  // Alguns anúncios retornam og:title genérico ("Mercado Livre"), embora o
  // JSON-LD ou o estado da página ainda contenha o nome real do produto.
  // Avaliar cada fonte separadamente evita que um metadado genérico bloqueie
  // um título válido encontrado em outra parte do mesmo HTML.
  const rawNameCandidates = [
    meta(html, 'og:title'),
    meta(html, 'twitter:title'),
    typeof product.name === 'string' ? product.name : null,
    ...stateProducts.flatMap(item => [
      typeof item.title === 'string' ? item.title : null,
      typeof item.name === 'string' ? item.name : null,
    ]),
    titleTag ? decode(titleTag.replace(/<[^>]+>/g, '')).trim() : null,
  ];
  const validTitles = rawNameCandidates
    .filter((value): value is string => typeof value === 'string' && value.trim().length >= 4)
    .map(value => {
      const withoutSite = value.trim()
        .replace(/\s*[|–-]\s*Mercado Livre.*$/i, '')
        .replace(/\s*\|\s*MercadoLibre.*$/i, '')
        .trim();
      return cleanProductTitle(withoutSite);
    })
    .filter(candidate => candidate.name.length >= 4 &&
      !/^(mercado livre|mercadolivre|mercado libre|mercadolibre)$/i.test(candidate.name));
  const cleanedTitle = validTitles[0] ?? null;
  const name = cleanedTitle?.name ?? null;
  if (!name) throw new Error('Não consegui identificar o nome do produto na página pública.');
  const currentFromState = stateProducts.map(item =>
    nestedNumber(item.price ?? item.sale_price ?? item.salePrice ?? item.current_price ?? item.currentPrice)
  ).find(value => value !== null) ?? null;
  // Quando o título do anúncio termina explicitamente em "R$ ...", esse valor
  // é o preço exibido junto ao produto e tem prioridade sobre preço-base/metadados.
  const price = cleanedTitle?.trailingPrice ??
    numeric(meta(html, 'product:price:amount') ?? meta(html, 'og:price:amount')) ??
    nestedNumber(offers?.price) ?? currentFromState ??
    firstNumber(html, [
      /"price"\s*:\s*\{\s*"amount"\s*:\s*"?([\d.,]+)/i,
      /"price"\s*:\s*"?([\d]+[.,]\d{1,2})"?/i,
      /itemprop=["']price["'][^>]*content=["']([^"']+)/i,
      /content=["']([^"']+)["'][^>]*itemprop=["']price["']/i,
    ]) ??
    (() => {
      const fraction = html.match(/andes-money-amount__fraction[^>]*>([\d.]+)<\/span>/i)?.[1];
      const cents = html.match(/andes-money-amount__cents[^>]*>(\d{1,2})<\/span>/i)?.[1];
      return fraction ? numeric(fraction + (cents ? ',' + cents : '')) : null;
    })() ?? null;

  const originalState = stateProducts.map(item =>
    nestedNumber(item.original_price ?? item.originalPrice ?? item.price_before_discount ??
      item.priceBeforeDiscount ?? item.price_without_discount ?? item.priceWithoutDiscount ??
      item.base_price ?? item.basePrice ?? item.old_price ?? item.oldPrice)
  ).find(value => value !== null) ?? null;
  const originalRaw = originalState ??
    moneyAmountFromClass(html, /andes-money-amount--previous/i) ??
    firstNumber(html, [
      /["'](?:original_price|originalPrice|price_before_discount|priceBeforeDiscount|price_without_discount|priceWithoutDiscount|base_price|basePrice|old_price|oldPrice)["']\s*:\s*["']?([\d.,]+)/i,
      /(?:preço\s+original|preço\s+sem\s+desconto)[^\d]{0,50}(\d[\d.,]*[,.]\d{2})/i,
    ]);
  const originalPrice = price !== null && originalRaw !== null
    ? [originalRaw, originalRaw / 100, originalRaw / 1000, originalRaw / 100000]
        .map(value => Math.round(value * 100) / 100)
        .filter(value => value > price && value <= price * 20)
        .sort((x, y) => x - y)[0] ?? null
    : null;

  const ratingState = stateProducts.map(item => {
    const direct = validRating(item.rating_average ?? item.ratingAverage ?? item.average_rating ??
      item.averageRating ?? item.ratingValue ?? item.rating);
    if (direct !== null) return direct;
    const nested = item.rating ?? item.aggregateRating ?? item.reviewRating;
    if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
      const object = nested as Record<string, unknown>;
      for (const key of ['average', 'value', 'ratingValue', 'rating_average', 'ratingAverage', 'stars']) {
        const value = validRating(object[key]);
        if (value !== null) return value;
      }
    }
    return null;
  }).find(value => value !== null) ?? null;
  const rating = validRating(meta(html, 'product:rating:average') ?? meta(html, 'rating') ??
    meta(html, 'ratingValue') ?? aggregate?.ratingValue) ??
    ratingState ?? ratingFromJson(html) ?? ratingFromHtmlClass(html);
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
  const sales = soldRaw ? Number(soldRaw) :
    salesLabelNumber !== null && Number.isFinite(salesLabelNumber) ? Math.round(salesLabelNumber * salesMultiplier) : null;

  const productObjects = [...(product.name || product.title ? [product] : []), ...stateProducts]
    .filter(item => belongsToProduct(String(item.name ?? item.title ?? ''), name));
  const imageFromProductData = productObjects.map(productImageFromObject).find(value => value !== null) ?? null;
  // Nunca usar og:image ou a primeira URL mlstatic da página: podem ser banners.
  const image = imageFromProductData ?? productImageFromHtml(html, name);
  return {
    name, price, originalPrice: price !== null && originalPrice !== null && originalPrice > price ? originalPrice : null,
    rating: rating !== null && rating <= 5 ? rating : null, sales, niche: inferMercadoLivreNiche(name), image,
  };
}

/** Consulta primeiro a API pública oficial de itens; o HTML fica como fonte complementar. */
export interface MercadoLivreProductApiResult {
  data: Partial<MercadoLivreProductData> | null;
  diagnostic: string | null;
}

export async function fetchMercadoLivreProductApi(
  productUrl: string,
  fetcher: MercadoLivreLinkFetch = fetch,
  accessToken?: string,
): Promise<MercadoLivreProductApiResult> {
  let itemId: string | null = null;
  try {
    const url = new URL(productUrl);
    const match = (url.pathname + url.search).match(/\bMLB-?(\d{6,})\b/i);
    if (match) itemId = 'MLB' + match[1];
  } catch { return { data: null, diagnostic: 'Não foi possível interpretar o endereço do anúncio.' }; }
  if (!itemId) return { data: null, diagnostic: 'O ID MLB do anúncio não foi encontrado no endereço público.' };

  try {
    const headers: Record<string, string> = {
      'accept': 'application/json',
      'user-agent': 'GarimpeiPraVoce/1.0 (product preview)',
    };
    if (accessToken) headers.authorization = `Bearer ${accessToken}`;
    const response = await fetcher(`https://api.mercadolibre.com/items/${itemId}`, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) return { data: null, diagnostic: `API oficial do Mercado Livre respondeu HTTP ${response.status}.` };
    const item = await response.json() as Record<string, unknown>;
    if (typeof item.id !== 'string' || item.id.toUpperCase() !== itemId ||
        typeof item.title !== 'string' || item.title.trim().length < 4) {
      return { data: null, diagnostic: 'A API oficial respondeu, mas não trouxe os campos esperados do anúncio.' };
    }

    const pictures = Array.isArray(item.pictures) ? item.pictures : [];
    const image = safeProductImage(item.thumbnail) ??
      pictures.map(safeProductImage).find((value): value is string => value !== null) ?? null;
    const price = numeric(item.price);
    const rawOriginal = numeric(item.original_price) ?? numeric(item.base_price);
    const originalPrice = price !== null && rawOriginal !== null && rawOriginal > price ? rawOriginal : null;
    const sales = typeof item.sold_quantity === 'number' && Number.isFinite(item.sold_quantity) &&
      Number.isInteger(item.sold_quantity) && item.sold_quantity >= 0 ? item.sold_quantity : null;

    let rating: number | null = null;
    let ratingDiagnostic: string | null = null;
    if (accessToken) {
      try {
        const reviewsResponse = await fetcher(`https://api.mercadolibre.com/reviews/item/${itemId}`, {
          method: 'GET',
          headers: { accept: 'application/json', authorization: `Bearer ${accessToken}` },
          signal: AbortSignal.timeout(10000),
        });
        if (reviewsResponse.ok) {
          const reviews = await reviewsResponse.json() as Record<string, unknown>;
          const average = typeof reviews.rating_average === 'number' ? reviews.rating_average :
            typeof reviews.stars === 'number' ? reviews.stars : null;
          rating = average !== null && Number.isFinite(average) && average >= 0 && average <= 5 ? average : null;
          if (rating === null) ratingDiagnostic = 'A API de avaliações não retornou uma média válida.';
        } else {
          ratingDiagnostic = `A API de avaliações respondeu HTTP ${reviewsResponse.status}; a nota não foi incluída.`;
        }
      } catch {
        ratingDiagnostic = 'Não foi possível consultar a avaliação do anúncio; a prévia continuará sem nota.';
      }
    }

    return {
      data: {
        name: cleanProductTitle(item.title.trim()).name,
        price,
        originalPrice,
        rating,
        sales,
        image,
        niche: inferMercadoLivreNiche(item.title),
      },
      diagnostic: ratingDiagnostic,
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'falha inesperada';
    return { data: null, diagnostic: `Falha ao consultar a API oficial: ${reason.slice(0, 140)}.` };
  }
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
      method: 'GET', redirect: 'manual',
      headers: {
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
        'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        'accept-language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
      },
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
    if (length > 2_500_000) throw new Error('A página do produto é grande demais para processar com segurança.');
    return (await response.text()).slice(0, 2_500_000);
  }
  throw new Error('Não consegui abrir a página do produto.');
}
