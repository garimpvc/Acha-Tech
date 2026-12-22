import { createHash } from 'node:crypto';

const appId = process.env.SHOPEE_APP_ID;
const secret = process.env.SHOPEE_SECRET;
if (!appId || !secret) throw new Error('Missing SHOPEE_APP_ID or SHOPEE_SECRET');

const endpoint = 'https://open-api.affiliate.shopee.com.br/graphql';
const query = `query ProbeItemFeedSchema {
  queryType: __type(name: "Query") {
    fields {
      name
      args { name type { kind name ofType { kind name ofType { kind name ofType { kind name } } } } }
      type { kind name ofType { kind name ofType { kind name ofType { kind name } } } }
    }
  }
  connection: __type(name: "ItemFeedDataConnection") {
    fields { name type { kind name ofType { kind name ofType { kind name } } } }
  }
}`;
const payload = JSON.stringify({ query });
const timestamp = Math.floor(Date.now() / 1000);
const signature = createHash('sha256').update(`${appId}${timestamp}${payload}${secret}`).digest('hex');
const response = await fetch(endpoint, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `SHA256 Credential=${appId}, Timestamp=${timestamp}, Signature=${signature}` },
  body: payload,
});
const body = await response.json().catch(() => ({}));
if (!response.ok || body.errors?.length) {
  console.log(JSON.stringify({ httpStatus: response.status, errors: (body.errors ?? []).map(e => ({ message: e.message, code: e.extensions?.code })) }, null, 2));
  process.exit(1);
}
const fields = body.data?.queryType?.fields ?? [];
const names = ['listItemFeeds', 'getItemFeedData'];
const operations = Object.fromEntries(names.map(name => [name, fields.find(f => f.name === name) ?? null]));
console.log(JSON.stringify({
  operations,
  connectionFields: body.data?.connection?.fields ?? null,
  note: 'Read-only schema introspection. No product query or publication was performed.',
}, null, 2));
if (!operations.getItemFeedData) process.exit(2);
