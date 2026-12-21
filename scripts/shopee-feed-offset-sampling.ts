import { ShopeeClient } from '../src/shopee.js';

const appId = process.env.SHOPEE_APP_ID;
const secret = process.env.SHOPEE_SECRET;
if (!appId || !secret) throw new Error('Credenciais Shopee ausentes.');
const client = new ShopeeClient(appId, secret);

type Feed = { datafeedId: string; datafeedName: string; feedMode: string; totalCount: number; date: string };
type Row = { columns: string; updateType?: string | null };

async function main() {
  const query = `{
    full: listItemFeeds(feedMode: FULL) { feeds { datafeedId datafeedName totalCount date feedMode } }
    delta: listItemFeeds(feedMode: DELTA) { feeds { datafeedId datafeedName totalCount date feedMode } }
  }`;
  const feeds = await client.gql<{full:{feeds:Feed[]};delta:{feeds:Feed[]}}>(query);
  const targets: Array<{feed:Feed; offsets:number[]}> = [];
  for (const name of ['Shopee Brasil - 2022','Shopee Oficial BR - 2022']) {
    const full = feeds.full.feeds.find(f=>f.datafeedName===name);
    const delta = feeds.delta.feeds.find(f=>f.datafeedName===name);
    if (full) targets.push({feed:full,offsets:[0,500,5000,Math.max(0,Math.floor(full.totalCount/2)),Math.max(0,full.totalCount-1)]});
    if (delta) targets.push({feed:delta,offsets:[0,500,5000,Math.max(0,Math.floor(delta.totalCount/2)),Math.max(0,delta.totalCount-1)]});
  }
  const results=[];
  for (const target of targets) {
    const samples=[];
    for (const offset of [...new Set(target.offsets)]) {
      const id=target.feed.datafeedId.replaceAll('\\\\','\\\\\\\\').replaceAll('"','\\\\"');
      const q=`{ getItemFeedData(datafeedId: "${id}", offset: ${offset}, limit: 1) { rows { columns updateType } pageInfo { offset limit totalCount hasMore } } }`;
      const data=await client.gql<{getItemFeedData:{rows:Row[];pageInfo:{totalCount:number;hasMore:boolean}}}>(q);
      const row=data.getItemFeedData?.rows?.[0];
      let parsed:Record<string,unknown>={};
      try { if(row) parsed=JSON.parse(row.columns) as Record<string,unknown>; } catch {}
      samples.push({
        offset,
        updateType:row?.updateType??null,
        itemid:parsed.itemid??parsed.item_id??null,
        title:parsed.title??null,
        hasPriceFields:['price','sale_price','discount_percentage'].every(k=>Object.hasOwn(parsed,k)),
        price:parsed.price??null,
        sale_price:parsed.sale_price??null,
        discount_percentage:parsed.discount_percentage??null
      });
    }
    results.push({feed:target.feed.datafeedName,mode:target.feed.feedMode,totalCount:target.feed.totalCount,samples});
  }
  console.log(JSON.stringify({ok:true,results,note:'Até cinco registros por feed, em offsets espaçados; nenhuma varredura, publicação ou alteração de produção.'},null,2));
}
main().catch(e=>{console.error(JSON.stringify({ok:false,error:e instanceof Error?e.message:String(e)}));process.exit(1);});
