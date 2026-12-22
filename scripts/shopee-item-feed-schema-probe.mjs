import { createHash } from 'node:crypto';
const appId = process.env.SHOPEE_APP_ID, secret = process.env.SHOPEE_SECRET;
if (!appId || !secret) throw new Error('Missing Shopee API secrets');
const query = `query ProbeFeedTypes {
  feedMode: __type(name: "FeedMode") { enumValues { name } }
  feedList: __type(name: "ItemFeedListConnection") { fields { name type { kind name ofType { kind name ofType { kind name } } } } }
  feedRow: __type(name: "ItemFeedListRow") { fields { name type { kind name ofType { kind name ofType { kind name } } } } }
  feedDataRow: __type(name: "ItemFeedDataRow") { fields { name type { kind name ofType { kind name ofType { kind name } } } } }
}`;
const payload = JSON.stringify({ query }), timestamp = Math.floor(Date.now()/1000);
const signature = createHash('sha256').update(`${appId}${timestamp}${payload}${secret}`).digest('hex');
const res = await fetch('https://open-api.affiliate.shopee.com.br/graphql', { method:'POST', headers:{'Content-Type':'application/json',Authorization:`SHA256 Credential=${appId}, Timestamp=${timestamp}, Signature=${signature}`}, body:payload });
const body = await res.json();
if (!res.ok || body.errors?.length) { console.log(JSON.stringify({status:res.status,errors:(body.errors??[]).map(e=>({message:e.message,code:e.extensions?.code}))},null,2)); process.exit(1); }
console.log(JSON.stringify(body.data,null,2));
