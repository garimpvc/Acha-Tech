const shortUrl = 'https://s.shopee.com.br/2qX6xNEDJ5';

const headers = {
  'Accept': 'text/html,application/json;q=0.9,*/*;q=0.8',
  'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
};

function idsFromUrl(raw) {
  const patterns = [
    /-i\.(\d+)\.(\d+)/i,
    /\/product\/(\d+)\/(\d+)/i,
    /\/[^/]+\/(\d{6,})\/(\d{6,})(?:[/?]|$)/i,
  ];
  for (const pattern of patterns) {
    const match = raw.match(pattern);
    if (match) return { shopId: match[1], itemId: match[2] };
  }
  return null;
}

function brl(raw) {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Number((value / 100000).toFixed(2)) : null;
}

const redirect = await fetch(shortUrl, {
  redirect: 'follow',
  headers,
  signal: AbortSignal.timeout(25000),
});
const finalUrl = redirect.url || shortUrl;
console.log('SHORT_LINK_HTTP=' + redirect.status);
console.log('FINAL_URL=' + finalUrl);

const ids = idsFromUrl(finalUrl);
if (!ids) {
  const html = await redirect.text().catch(() => '');
  const discovered = html.match(/(?:itemid|item_id)\s*[=:]\s*["']?(\d{8,})/i)?.[1] ?? null;
  console.log('PRODUCT_IDS_NOT_FOUND=true');
  console.log('HTML_BYTES=' + Buffer.byteLength(html));
  console.log('EMBEDDED_ITEM_ID=' + (discovered ?? 'none'));
  process.exit(0);
}

console.log('SHOP_ID=' + ids.shopId);
console.log('ITEM_ID=' + ids.itemId);

const apiUrl = new URL('https://shopee.com.br/api/v4/item/get');
apiUrl.searchParams.set('shopid', ids.shopId);
apiUrl.searchParams.set('itemid', ids.itemId);

const api = await fetch(apiUrl, {
  headers: { 'Accept': 'application/json', 'Referer': finalUrl },
  signal: AbortSignal.timeout(25000),
});
console.log('ITEM_API_HTTP=' + api.status);
const raw = await api.text();
let payload;
try { payload = JSON.parse(raw); } catch {}
const item = payload?.data ?? payload?.item ?? null;
if (!item) {
  console.log('ITEM_API_JSON=false');
  console.log('ITEM_API_RESPONSE_BYTES=' + Buffer.byteLength(raw));
  console.log('ITEM_API_ERROR=' + (payload?.error_msg ?? payload?.error ?? 'no structured item data'));
  process.exit(0);
}

const fields = {
  name: item.name ?? null,
  price: item.price ?? null,
  price_before_discount: item.price_before_discount ?? null,
  price_min: item.price_min ?? null,
  price_max: item.price_max ?? null,
  price_min_before_discount: item.price_min_before_discount ?? null,
  price_max_before_discount: item.price_max_before_discount ?? null,
  discount: item.discount ?? null,
  show_discount: item.show_discount ?? null,
  raw_discount: item.raw_discount ?? null,
};
console.log('ITEM_FIELDS=' + JSON.stringify(fields));
console.log('NORMALIZED=' + JSON.stringify({
  current: brl(fields.price),
  original: brl(fields.price_before_discount),
  currentMin: brl(fields.price_min),
  originalMin: brl(fields.price_min_before_discount),
  currentMax: brl(fields.price_max),
  originalMax: brl(fields.price_max_before_discount),
}));
