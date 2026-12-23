export interface ShopeeFeedPriceInput {
  price: unknown;
  sale_price: unknown;
  discount_percentage: unknown;
  model_ids?: unknown;
  model_names?: unknown;
}
export interface ShopeeLivePriceInput { priceMin: unknown; priceMax: unknown; priceDiscountRate: unknown; }
export interface VerifiedShopeePrices {
  currentPrice: number;
  originalPrice: number | null;
  discount: number;
  verified: boolean;
  reason: 'verified' | 'no-discount' | 'multiple-models' | 'invalid-price' | 'live-price-mismatch' | 'discount-mismatch';
}
const amount = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number(String(value).replace(',', '.'));
  return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed * 100) / 100 : null;
};
const percentage = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number(String(value).replace(',', '.'));
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 100 ? Math.round(parsed) : null;
};
const modelCount = (value: unknown): number => {
  if (value === null || value === undefined || value === '') return 0;
  if (Array.isArray(value)) return value.filter((entry) => entry !== null && entry !== undefined && String(entry).trim() !== '').length;
  const text = String(value).trim();
  if (!text) return 0;
  if (text.startsWith('[')) {
    try { const parsed: unknown = JSON.parse(text); if (Array.isArray(parsed)) return parsed.filter((entry) => entry !== null && entry !== undefined && String(entry).trim() !== '').length; } catch { /* fallback delimiters */ }
  }
  return text.replace(/^\[|\]$/g, '').replace(/["']/g, '').split(/[,;|]/).map((part) => part.trim()).filter(Boolean).length;
};
const sameMoney = (a: number, b: number): boolean => Math.abs(a - b) <= 0.01;
/** Only releases the feed's original price when feed and live offer match exactly enough. */
export function verifyShopeeFeedPrices(feed: ShopeeFeedPriceInput, live: ShopeeLivePriceInput): VerifiedShopeePrices {
  const feedCurrent = amount(feed.sale_price);
  const previous = amount(feed.price);
  const feedDiscount = percentage(feed.discount_percentage);
  const liveMin = amount(live.priceMin);
  const liveMax = amount(live.priceMax);
  const liveDiscount = percentage(live.priceDiscountRate);
  const displayCurrent = liveMin ?? feedCurrent ?? 0;
  if (feedCurrent === null || previous === null || feedDiscount === null || liveMin === null || liveMax === null || liveDiscount === null) {
    return { currentPrice: displayCurrent, originalPrice: null, discount: liveDiscount ?? 0, verified: false, reason: 'invalid-price' };
  }
  // Live API is authoritative for the current price; never show a stale feed price as current.
  if (!sameMoney(feedCurrent, liveMin) || !sameMoney(feedCurrent, liveMax)) {
    return { currentPrice: liveMin, originalPrice: null, discount: liveDiscount, verified: false, reason: 'live-price-mismatch' };
  }
  const models = Math.max(modelCount(feed.model_ids), modelCount(feed.model_names));
  if (models > 1) return { currentPrice: liveMin, originalPrice: null, discount: liveDiscount, verified: false, reason: 'multiple-models' };
  if (feedDiscount !== liveDiscount) return { currentPrice: liveMin, originalPrice: null, discount: liveDiscount, verified: false, reason: 'discount-mismatch' };
  if (previous <= feedCurrent || feedDiscount < 5) return { currentPrice: liveMin, originalPrice: null, discount: liveDiscount, verified: true, reason: 'no-discount' };
  return { currentPrice: liveMin, originalPrice: previous, discount: liveDiscount, verified: true, reason: 'verified' };
}
