import { createHash } from 'node:crypto';
const appId=process.env.SHOPEE_APP_ID,secret=process.env.SHOPEE_SECRET;
if(!appId||!secret) throw new Error('Missing Shopee API secrets');
const query=`query { feedData: __type(name:"ItemFeedDataConnection") { fields { name type { kind name ofType { kind name ofType { kind name ofType { kind name } } } } } row: __type(name:"ItemFeedData") { name fields { name type { kind name ofType { kind name ofType { kind name } } } } } }`;
const payload=JSON.stringify({query}),timestamp=Math.floor(Date.now()/1000);
const signature=createHash('sha256').update(`${appId}${timestamp}${payload}${secret}`).digest('hex');
const res=await fetch('https://open-api.affiliate.shopee.com.br/graphql',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`SHA256 Credential=${appId}, Timestamp=${timestamp}, Signature=${signature}`},body:payload});
const body=await res.json();
console.log(JSON.stringify({httpStatus:res.status,data:body.data,errors:(body.errors??[]).map(e=>({message:e.message,code:e.extensions?.code}))},null,2));
