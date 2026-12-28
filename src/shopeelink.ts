
import type { FetchLike } from './shopee.ts';

/**
 * Modo manual: você gera o link de afiliado na Shopee e manda para o bot.
 * O link é publicado exatamente como foi enviado.
 */

const SHOPEE_HOSTS = /(^|\.)(shopee\.com\.br|shope\.ee|shp\.ee)$/i;

export function isShopeeUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && SHOPEE_HOSTS.test(u.hostname);
  } catch {
    return false;
  }
}

export interface ParsedLink {
  link: string;
  title: string | null;
  price: number | null;
  originalPrice: number | null;
  coupon: string | null;
  couponLink: string | null;
}

export function parsePrice(raw: string | undefined): number | null {
  if (!raw) return null;
  const n = Number(raw.replace(/[^\d,.]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
}

export function parseLinks(text: string): { items: ParsedLink[]; invalid: string[] } {
  const body = text.replace(/^\/add(@\w+)?\s*/i, '');
  const items: ParsedLink[] = [];
  const invalid: string[] = [];

  for (const line of body.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const [first, titlePart, pricePart, originalPricePart, couponPart, couponLinkPart] =
      line.split('|').map((s) => s.trim());

    const url = first?.match(/https?:\/\/\S+/)?.[0];
    if (!url) continue;

    if (!isShopeeUrl(url)) {
      invalid.push(url);
      continue;
    }

    const couponUrl = couponLinkPart?.match(/https?:\/\/\S+/)?.[0] ?? null;

    items.push({
      link: url,
      title: titlePart || null,
      price: parsePrice(pricePart),
      originalPrice: parsePrice(originalPricePart),
      coupon: couponPart || null,
      couponLink: couponUrl && isShopeeUrl(couponUrl) ? couponUrl : null,
    });
  }

  return { items, invalid };
}

const decode = (s: string) =>
  s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

function meta(html: string, prop: string): string | null {
  const a = new RegExp(`<meta[^>]+(?:property|name|itemprop)=["']${prop}["'][^>]*content=["']([^"']+)["']`, 'i');
  const b = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name|itemprop)=["']${prop}["']`, 'i');
  const m = html.match(a) ?? html.match(b);
  return m ? decode(m[1]).trim() : null;
}

export function nameFromShopeeUrl(raw: string): string | null {
  try {
    const path = decodeURIComponent(new URL(raw).pathname);
    const m = path.match(/\/([^/]+)-i\.\d+\.\d+/);
    if (!m) return null;
    const name = m[1].replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
    return name.length >= 4 ? name : null;
  } catch {
    return null;
  }
}

export function shopIdFromShopee(raw: string): string | null {
  try {
    const url = new URL(raw);
    const match = url.pathname.match(/-i\.(\d+)\.\d+/i)
      ?? url.pathname.match(/\/product\/(\d+)\/\d+/i);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

export function itemIdFromShopee(raw: string, html = ''): string | null {
  for (const source of [raw, html]) {
    for (const pattern of [/-i\.\d+\.(\d+)/i, /\/product\/\d+\/(\d+)/i, /(?:item_id|itemId|itemid)\s*[=:]\s*["']?(\d{6,})/i]) {
      const match = source.match(pattern);
      if (match?.[1]) return match[1];
    }
  }
  return null;
}

/**
 * Lê o preço "antes" diretamente dos dados incorporados na página oficial.
 * A Shopee pode serializar preços em reais, centavos ou unidades de 1e-5;
 * a escala é validada contra o preço atual e o desconto informado pela oferta.
 */
export function originalPriceFromShopeeHtml(html: string, currentPrice: number, discountRate?: number): number | null {
  // A página pode trazer JSON normal, escapado em scripts ou com entidades HTML.
  const searchable = decode(html).replace(/\\(["'])/g, '$1');
  const pattern = /["']?(?:price_before_discount|priceBeforeDiscount|original_price|originalPrice)["']?\s*:\s*(?:\{[^}]{0,160}?(?:single_value|value)["']?\s*:\s*)?["']?(\d+(?:\.\d+)?)/gi;
  const candidates = new Set<number>();
  for (const match of searchable.matchAll(pattern)) {
    const raw = Number(match[1]);
    if (!Number.isFinite(raw) || raw <= 0) continue;
    for (const scale of [1, 100, 100000]) {
      const value = Math.round((raw / scale) * 100) / 100;
      if (value > currentPrice && value <= currentPrice * 20) candidates.add(value);
    }
  }

  if (!candidates.size) return null;
  const expected = discountRate && discountRate > 0 && discountRate < 100 ? discountRate : null;
  const ranked = [...candidates].map(value => ({
    value,
    difference: expected === null ? 0 : Math.abs((1 - currentPrice / value) * 100 - expected),
  })).sort((x, y) => x.difference - y.difference);

  // O percentual da API pode vir arredondado; o preço continua tendo de vir do HTML.
  const best = ranked[0];
  if (!best || (expected !== null && best.difference > 5)) return null;
  return best.value;
}

export async function enrichShopee(link: string, fetcher: FetchLike = fetch, currentPrice?: number | null, discountRate?: number): Promise<{ title: string | null; image: string | null; price: number | null; originalPrice: number | null; itemId: string | null; pageStatus: number | null; htmlLength: number; pageError: string | null; priceKeySamples: string[]; currencySamples: string[]; detailApiStatus: number | null; detailApiError: string | null }> {
  try {
    const res = await fetcher(link, {
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36',
        'Accept-Language': 'pt-BR,pt;q=0.9',
      },
    });
    const finalUrl = res.url || link;
    const setCookie = res.headers.get('set-cookie');
    const pageCookies = setCookie
      ? setCookie.split(/,(?=\s*[^;,\s]+=)/).map(part => part.split(';', 1)[0].trim()).filter(Boolean).join('; ')
      : '';
    const html = res.ok ? (await res.text()).slice(0, 600_000) : '';
    const diagnosticHtml = decode(html);
    const priceKeySamples = [...diagnosticHtml.matchAll(/["']([^"']*(?:price|preço)[^"']*)["']\s*:\s*([^,}]{1,40})/gi)]
      .slice(0, 12).map(match => `${match[1]}=${match[2].trim()}`);
    const currencySamples = [...diagnosticHtml.matchAll(/R\$\s*[\d.]+,\d{2}/gi)]
      .slice(0, 20).map(match => match[0]);
    const og = meta(html, 'og:title')?.replace(/\s*\|\s*Shopee Brasil.*$/i, '').trim() || null;
    const title = og && !/^shopee/i.test(og) ? og : nameFromShopeeUrl(finalUrl);
    const itemId = itemIdFromShopee(finalUrl, html);
    const image = meta(html, 'og:image');
    const priceRaw = meta(html, 'product:price:amount') ?? meta(html, 'price');
    const price = priceRaw && Number.isFinite(Number(priceRaw)) && Number(priceRaw) > 0 ? Number(priceRaw) : null;
    const basePrice = currentPrice ?? price;
    let originalPrice = basePrice !== null ? originalPriceFromShopeeHtml(html, basePrice, discountRate) : null;
    let detailApiStatus: number | null = null;
    let detailApiError: string | null = null;

    // A página pública atual é uma shell de SPA e pode não conter os dados do produto.
    // Nesse caso, consulta o endpoint JSON público oficial da própria página Shopee.
    const shopId = shopIdFromShopee(finalUrl);
    if (originalPrice === null && basePrice !== null && itemId && shopId) {
      try {
        const detailUrl = new URL('https://shopee.com.br/api/v4/pdp/get_pc');
        detailUrl.searchParams.set('shop_id', shopId);
        detailUrl.searchParams.set('item_id', itemId);
        const detail = await fetcher(detailUrl.toString(), {
          redirect: 'follow',
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36',
            'Accept': 'application/json, text/plain, */*',
            'Accept-Language': 'pt-BR,pt;q=0.9',
            'Referer': finalUrl,
            'X-Requested-With': 'XMLHttpRequest',
            ...(pageCookies ? { Cookie: pageCookies } : {}),
          },
        });
        detailApiStatus = detail.status;
        if (!detail.ok) {
          detailApiError = `HTTP ${detail.status}`;
        } else {
          const payload = await detail.text();
          const detailJson = JSON.parse(payload) as { data?: unknown; error?: number; error_msg?: string };
          if (detailJson.error && detailJson.error !== 0) {
            detailApiError = detailJson.error_msg || `Shopee API error ${detailJson.error}`;
          } else {
            originalPrice = originalPriceFromShopeeHtml(payload, basePrice, discountRate);
          }
        }
      } catch (error) {
        detailApiError = error instanceof Error ? error.message : String(error);
      }
    }
    return {
      title, image, price, originalPrice, itemId,
      pageStatus: res.status, htmlLength: html.length, priceKeySamples, currencySamples,
      pageError: res.ok ? null : `HTTP ${res.status}`,
      detailApiStatus, detailApiError,
    };
  } catch (error) {
    return {
      title: null, image: null, price: null, originalPrice: null,
      itemId: itemIdFromShopee(link), pageStatus: null, htmlLength: 0, priceKeySamples: [], currencySamples: [], detailApiStatus: null, detailApiError: null,
      pageError: error instanceof Error ? error.message : String(error),
    };
  }
}
