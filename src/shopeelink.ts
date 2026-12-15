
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

export function itemIdFromShopee(raw: string, html = ''): string | null {
  for (const source of [raw, html]) {
    for (const pattern of [/-i\.\d+\.(\d+)/i, /\/product\/\d+\/(\d+)/i, /(?:item_id|itemId|itemid)\s*[=:]\s*["']?(\d{6,})/i]) {
      const match = source.match(pattern);
      if (match?.[1]) return match[1];
    }
  }
  return null;
}

export async function enrichShopee(link: string, fetcher: FetchLike = fetch): Promise<{ title: string | null; image: string | null; price: number | null; itemId: string | null }> {
  try {
    const res = await fetcher(link, {
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36',
        'Accept-Language': 'pt-BR,pt;q=0.9',
      },
    });
    const finalUrl = res.url || link;
    const html = res.ok ? (await res.text()).slice(0, 600_000) : '';
    const og = meta(html, 'og:title')?.replace(/\s*\|\s*Shopee Brasil.*$/i, '').trim() || null;
    const title = og && !/^shopee/i.test(og) ? og : nameFromShopeeUrl(finalUrl);
    const itemId = itemIdFromShopee(finalUrl, html);
    const image = meta(html, 'og:image');
    const priceRaw = meta(html, 'product:price:amount') ?? meta(html, 'price');
    const price = priceRaw && Number.isFinite(Number(priceRaw)) && Number(priceRaw) > 0 ? Number(priceRaw) : null;
    return { title, image, price, itemId };
  } catch {
    return { title: null, image: null, price: null, itemId: itemIdFromShopee(link) };
  }
}
