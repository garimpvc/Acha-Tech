import { loadConfig } from '../src/config.ts';
import { refreshCatalog } from '../src/catalog.ts';
import { ShopeeClient } from '../src/shopee.ts';

const appId = process.env.SHOPEE_APP_ID;
const secret = process.env.SHOPEE_SECRET;
if (!appId || !secret) throw new Error('Credenciais Shopee ausentes.');
const client = new ShopeeClient(appId, secret);
const config = loadConfig();
const sampleConfig = { ...config, nichos: config.nichos.map(n => ({ ...n, palavrasChave: n.palavrasChave.slice(0, 2) })) };
const catalog = await refreshCatalog(client, sampleConfig, new Date());
const candidates = [...new Map(catalog.products.map(p => [p.itemId, p])).values()];

type Feed = { datafeedId: string; datafeedName: string; totalCount: number; date?: string };
type Page = { rows: Array<{ columns: string; updateType?: string | null }>; pageInfo: { offset: number; totalCount: number } };
const listed = await client.gql<{ listItemFeeds: { feeds: Feed[] } }>('{ listItemFeeds(feedMode: FULL) { feeds { datafeedId datafeedName totalCount date } } }');
const feed = listed.listItemFeeds.feeds.find(f => f.datafeedName === 'Shopee Oficial BR - 2022');
if (!feed || feed.totalCount > 100000) throw new Error('Feed FULL oficial ausente ou acima do limite de segurança.');
const id = feed.datafeedId.replaceAll('\\\\', '\\\\\\\\').replaceAll('"', '\\\"');
const targetIds = new Set(candidates.map(p => p.itemId));
const matches = new Map<string, { title: string | null; price: number | null; salePrice: number | null; discount: number | null; updateType: string }>();
let pages = 0, rowsRead = 0, parseErrors = 0, deleteRows = 0;
for (let offset = 0; offset < feed.totalCount; offset += 500) {
  const q = `{ getItemFeedData(datafeedId: "${id}", offset: ${offset}, limit: 500) { rows { columns updateType } pageInfo { offset totalCount } } }`;
  const response = await client.gql<{ getItemFeedData: Page }>(q);
  const page = response.getItemFeedData;
  if (!page || page.pageInfo.offset !== offset || page.rows.length === 0) throw new Error(`Página inválida no offset ${offset}; interrompido.`);
  pages++; rowsRead += page.rows.length;
  for (const row of page.rows) {
    if ((row.updateType || '').toUpperCase() === 'DELETE') { deleteRows++; continue; }
    try {
      const item = JSON.parse(row.columns) as Record<string, unknown>;
      const itemId = item.itemid == null ? '' : String(item.itemid);
      if (!targetIds.has(itemId)) continue;
      const n = (v: unknown) => {
        if (v === null || v === undefined || v === '') return null;
        const x = Number(v); return Number.isFinite(x) ? x : null;
      };
      matches.set(itemId, {
        title: typeof item.title === 'string' ? item.title : null,
        price: n(item.price), salePrice: n(item.sale_price),
        discount: n(item.discount_percentage), updateType: row.updateType || 'UNSPECIFIED'
      });
    } catch { parseErrors++; }
  }
}
const products = candidates.map(p => {
  const f = matches.get(p.itemId);
  const currentPriceMatches = Boolean(f && f.salePrice !== null && p.price !== null && Math.abs(f.salePrice-p.price)<0.011);
  const discountMatches = Boolean(f && f.discount !== null && Math.abs(f.discount-p.discount)<0.01);
  const eligibleForReferencePriceReview = Boolean(f && f.price !== null && f.salePrice !== null && f.price>f.salePrice && f.discount !== null && f.discount>0);
  return { itemId:p.itemId, niche:p.niche, title:p.name.slice(0,100), apiCurrentPrice:p.price, apiDiscount:p.discount,
    foundInFeed:Boolean(f), feedReferencePrice:f?.price??null, feedSalePrice:f?.salePrice??null, feedDiscount:f?.discount??null,
    currentPriceMatches, discountMatches, eligibleForReferencePriceReview };
});
const found=products.filter(p=>p.foundInFeed);
console.log(JSON.stringify({
  ok:true,
  sample:{keywordsPerNiche:2,sortTypes:[2,5],queries:catalog.queries,apiOffersFound:catalog.found,finalCandidates:candidates.length},
  feed:{name:feed.datafeedName,date:feed.date??null,totalCount:feed.totalCount,pagesRead:pages,rowsRead,deleteRows,parseErrors},
  comparison:{candidatesFoundInFeed:found.length,candidatesMissingFromFeed:candidates.length-found.length,
    currentPriceMatches:products.filter(p=>p.currentPriceMatches).length,
    discountMatches:products.filter(p=>p.discountMatches).length,
    havePlausibleReferencePrice:products.filter(p=>p.eligibleForReferencePriceReview).length},
  products,
  safety:'Leitura integral somente do feed FULL oficial (limite de segurança 100 mil) e amostra da ProductOfferV2. DELETE ignorados. Sem persistência, publicação, alterações em D1 ou deploy.'
},null,2));

// Read-only official-feed coverage diagnostic; intentionally isolated from production.
