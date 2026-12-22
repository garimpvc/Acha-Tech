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

const pageHtml = await redirect.clone().text().catch(() => '');
console.log('PRODUCT_HTML_BYTES=' + Buffer.byteLength(pageHtml));
for (const key of ['price_before_discount', 'price_min_before_discount', 'priceBeforeDiscount', 'original_price', 'originalPrice']) {
  const at = pageHtml.indexOf(key);
  if (at >= 0) {
    console.log('HTML_FIELD_' + key + '=' + pageHtml.slice(Math.max(0, at - 100), Math.min(pageHtml.length, at + 220)).replace(/\\s+/g, ' '));
  } else {
    console.log('HTML_FIELD_' + key + '=not_found');
  }
}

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
let resolvedItem = item;
let source = 'item/get';
if (!resolvedItem) {
  console.log('ITEM_API_JSON=false');
  console.log('ITEM_API_RESPONSE_BYTES=' + Buffer.byteLength(raw));
  console.log('ITEM_API_ERROR=' + (payload?.error_msg ?? payload?.error ?? 'no structured item data'));

  // Fallback read-only: product search results can expose item_basic.price_before_discount.
  const searchUrl = new URL('https://shopee.com.br/api/v4/search/search_items');
  searchUrl.searchParams.set('by', 'relevancy');
  searchUrl.searchParams.set('keyword', 'Livro Sensorial Bebê Toque E Sinta O Mundo da Fazenda Animais de Estimação Texturas Para Crianças');
  searchUrl.searchParams.set('limit', '60');
  searchUrl.searchParams.set('newest', '0');
  searchUrl.searchParams.set('order', 'desc');
  searchUrl.searchParams.set('page_type', 'search');
  searchUrl.searchParams.set('scenario', 'PAGE_GLOBAL_SEARCH');
  searchUrl.searchParams.set('version', '2');
  const search = await fetch(searchUrl, {
    headers: {
      'Accept': 'application/json',
      'Referer': 'https://shopee.com.br/',
      'x-api-source': 'pc',
      'x-requested-with': 'XMLHttpRequest',
    },
    signal: AbortSignal.timeout(25000),
  });
  console.log('SEARCH_API_HTTP=' + search.status);
  const searchRaw = await search.text();
  let searchPayload;
  try { searchPayload = JSON.parse(searchRaw); } catch {}
  const rows = searchPayload?.data?.items ?? [];
  const matched = rows.find(row => String(row?.item_basic?.itemid) === ids.itemId);
  if (matched?.item_basic) {
    resolvedItem = matched.item_basic;
    source = 'search_items.item_basic';
  } else {
    console.log('SEARCH_API_ERROR=' + (searchPayload?.error_msg ?? searchPayload?.error ?? 'product ID not found in search results'));
    console.log('SEARCH_RESULT_COUNT=' + rows.length);
    process.exit(0);
  }
}
console.log('PRICE_SOURCE=' + source);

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
