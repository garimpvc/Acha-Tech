import { createHash } from 'node:crypto';
const appId=process.env.SHOPEE_APP_ID,secret=process.env.SHOPEE_SECRET;
if(!appId||!secret) throw new Error('Missing Shopee API secrets');
const datafeedId='428536169534861312_FULL_2026-12-21';
const start=75000,end=90000,allKeys=new Set(),matches=[];let totalRows=0,lastStatus=0,errors=[];
for(let offset=start;offset<end;offset+=500){
  const query=`query { sample: getItemFeedData(datafeedId: "${datafeedId}", offset: ${offset}, limit: 500) { rows { columns updateType } } }`;
  const payload=JSON.stringify({query}),timestamp=Math.floor(Date.now()/1000);
  const signature=createHash('sha256').update(`${appId}${timestamp}${payload}${secret}`).digest('hex');
  const res=await fetch('https://open-api.affiliate.shopee.com.br/graphql',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`SHA256 Credential=${appId}, Timestamp=${timestamp}, Signature=${signature}`},body:payload});
  lastStatus=res.status;const body=await res.json();
  if(body.errors?.length){errors=body.errors.map(e=>({message:e.message,code:e.extensions?.code}));break;}
  const rows=body.data?.sample?.rows??[];totalRows+=rows.length;
  for(const row of rows){try{const item=JSON.parse(row.columns);Object.keys(item).forEach(k=>allKeys.add(k));if(String(item.itemid)==='46806113236')matches.push(item);}catch{}}
  if(rows.length<500)break;
}
const keys=[...allKeys].sort();
console.log(JSON.stringify({httpStatus:lastStatus,range:{start,end},rowCount:totalRows,keys,priceFields:keys.filter(k=>/price|discount/i.test(k)),matches,errors},null,2));
