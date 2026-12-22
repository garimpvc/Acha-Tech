import { createHash } from 'node:crypto';
const appId=process.env.SHOPEE_APP_ID,secret=process.env.SHOPEE_SECRET;
if(!appId||!secret) throw new Error('Missing Shopee API secrets');
const query=`query { sample: getItemFeedData(datafeedId: "428535457031659520_FULL_2026-12-21", offset: 0, limit: 1000) { rows { columns updateType } } }`;
const payload=JSON.stringify({query}),timestamp=Math.floor(Date.now()/1000);
const signature=createHash('sha256').update(`${appId}${timestamp}${payload}${secret}`).digest('hex');
const res=await fetch('https://open-api.affiliate.shopee.com.br/graphql',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`SHA256 Credential=${appId}, Timestamp=${timestamp}, Signature=${signature}`},body:payload});
const body=await res.json();
const rows=body.data?.sample?.rows??[]; const parsed=rows.map(r=>{try{return JSON.parse(r.columns)}catch{return {}}}); const keys=[...new Set(parsed.flatMap(x=>Object.keys(x)))].sort(); const matches=parsed.filter(x=>String(x.itemid)==="46806113236"); console.log(JSON.stringify({httpStatus:res.status,rowCount:rows.length,keys,priceFields:keys.filter(k=>/price|discount/i.test(k)),matches,errors:(body.errors??[]).map(e=>({message:e.message,code:e.extensions?.code}))},null,2));
