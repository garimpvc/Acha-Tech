import { createHash } from 'node:crypto';

const appId = process.env.SHOPEE_APP_ID;
const secret = process.env.SHOPEE_SECRET;
if (!appId || !secret) throw new Error('Missing SHOPEE_APP_ID or SHOPEE_SECRET');

const endpoint = 'https://open-api.affiliate.shopee.com.br/graphql';
const query = `query ProbeItemFeedSchema {
  __schema {
    queryType {
      fields {
        name
        args {
          name
          type { kind name ofType { kind name ofType { kind name ofType { kind name } } } }
        }
        type { kind name ofType { kind name ofType { kind name ofType { kind name } } } }
      }
    }
  }
}`;
const payload = JSON.stringify({ query });
const timestamp = Math.floor(Date.now() / 1000);
const signature = createHash('sha256')
  .update(`${appId}${timestamp}${payload}${secret}`)
  .digest('hex');

const response = await fetch(endpoint, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    Authorization: `SHA256 Credential=${appId}, Timestamp=${timestamp}, Signature=${signature}`,
  },
  body: payload,
});
const body = await response.json().catch(() => ({}));
if (!response.ok || body.errors?.length) {
  const safeErrors = (body.errors ?? []).map(e => ({
    message: e.message,
    code: e.extensions?.code,
  }));
  console.log(JSON.stringify({ httpStatus: response.status, errors: safeErrors }, null, 2));
  process.exit(1);
}
const fields = body.data?.__schema?.queryType?.fields ?? [];
const target = fields.find(f => f.name === 'getItemFeedData');
console.log(JSON.stringify({
  operationFound: Boolean(target),
  operation: target ?? null,
  note: 'Schema discovery only. No product query, publication, or production change was performed.',
}, null, 2));
if (!target) process.exit(2);
