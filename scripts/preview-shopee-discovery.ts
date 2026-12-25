import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { loadConfig } from '../src/config.ts';
import { refreshCatalog } from '../src/catalog.ts';
import { ShopeeClient } from '../src/shopee.ts';

const appId = process.env.SHOPEE_APP_ID?.trim();
const secret = process.env.SHOPEE_SECRET?.trim();
if (!appId || !secret) throw new Error('Credenciais da Open API Shopee ausentes; prévia não executada.');

const config = loadConfig();
const client = new ShopeeClient(appId, secret);
const result = await refreshCatalog(client, config, new Date());
const summary = {
  generatedAt: new Date().toISOString(),
  mode: 'read-only',
  published: false,
  queries: result.queries,
  offersFound: result.found,
  approvedProducts: result.products.length,
  errors: result.errors,
  byNiche: Object.fromEntries(config.nichos.map((niche) => {
    const products = result.products.filter((product) => product.niche === niche.id);
    return [niche.id, {
      count: products.length,
      samples: products.slice(0, 15).map(({ name, price, rating, sales, commissionRate, discount, index }) => ({
        name, price, rating, sales, commissionRate, discount, score: index,
      })),
    }];
  })),
};
const output = resolve('artifacts/shopee-discovery-preview.json');
await mkdir('artifacts', { recursive: true });
await writeFile(output, JSON.stringify(summary, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({
  mode: summary.mode,
  published: summary.published,
  queries: summary.queries,
  offersFound: summary.offersFound,
  approvedProducts: summary.approvedProducts,
  errors: summary.errors.length,
  byNiche: Object.fromEntries(Object.entries(summary.byNiche).map(([id, value]) => [id, value.count])),
  artifact: output,
}, null, 2));
