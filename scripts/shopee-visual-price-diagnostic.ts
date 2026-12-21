import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { ShopeeClient } from '../src/shopee.js';

const appId = process.env.SHOPEE_APP_ID;
const secret = process.env.SHOPEE_SECRET;
if (!appId || !secret) throw new Error('Credenciais Shopee ausentes no ambiente de teste.');

const client = new ShopeeClient(appId, secret);
const query = \`{ productOfferV2(page: 1, limit: 20) { nodes { itemId productName productLink price priceMin priceMax priceDiscountRate } } }\`;
const data = await client.gql<{ productOfferV2?: { nodes?: Array<{
  itemId: string | number;
  productName?: string;
  productLink?: string;
  price?: string | number;
  priceMin?: string | number;
  priceMax?: string | number;
  priceDiscountRate?: number;
}> } }>(query);

const offers = (data.productOfferV2?.nodes ?? [])
  .filter((offer) => offer.productLink && Number(offer.priceDiscountRate ?? 0) > 0)
  .slice(0, 3);

if (!offers.length) throw new Error('A API não retornou produtos com link e desconto para o diagnóstico.');

await mkdir('artifacts/shopee-visual', { recursive: true });
const browser = await chromium.launch({ headless: true });
const results = [];

try {
  for (const offer of offers) {
    const page = await browser.newPage({
      viewport: { width: 1365, height: 1000 },
      locale: 'pt-BR',
      timezoneId: 'America/Sao_Paulo',
    });
    const entry = {
      itemId: String(offer.itemId),
      productName: offer.productName ?? null,
      productLink: offer.productLink,
      apiPrice: offer.price ?? null,
      apiPriceMin: offer.priceMin ?? null,
      apiPriceMax: offer.priceMax ?? null,
      apiDiscountRate: offer.priceDiscountRate ?? null,
      navigationStatus: null as number | null,
      finalUrl: null as string | null,
      pageTitle: null as string | null,
      bodyTextLength: 0,
      visiblePriceTexts: [] as string[],
      bodyTextExcerpt: '',
      screenshot: '',
      error: null as string | null,
    };

    try {
      const response = await page.goto(offer.productLink!, {
        waitUntil: 'domcontentloaded',
        timeout: 60000,
      });
      entry.navigationStatus = response?.status() ?? null;
      await page.waitForTimeout(10000);
      await page.evaluate(() => window.scrollTo(0, Math.min(700, document.body.scrollHeight)));
      await page.waitForTimeout(2000);

      entry.finalUrl = page.url();
      entry.pageTitle = await page.title();
      const bodyText = await page.locator('body').innerText({ timeout: 15000 }).catch(() => '');
      entry.bodyTextLength = bodyText.length;

      const matches = [...bodyText.matchAll(/.{0,65}R\$\s?[\d.]+,\d{2}.{0,65}/g)]
        .map((match) => (match[0] ?? '').replace(/\s+/g, ' ').trim());
      entry.visiblePriceTexts = [...new Set(matches)].slice(0, 12);
      entry.bodyTextExcerpt = bodyText.slice(0, 1800);
      entry.screenshot = \`artifacts/shopee-visual/\${entry.itemId}.png\`;
      await page.screenshot({ path: entry.screenshot, fullPage: true, timeout: 30000 }).catch((error) => {
        entry.error = \`Screenshot: \${error instanceof Error ? error.message : String(error)}\`;
      });
    } catch (error) {
      entry.error = error instanceof Error ? error.message : String(error);
      entry.finalUrl = page.url();
      entry.pageTitle = await page.title().catch(() => null);
    }

    results.push(entry);
    await page.close();
  }
} finally {
  await browser.close();
}

const report = {
  ok: true,
  mode: 'read-only browser rendering; no Telegram or publishing calls',
  browser: 'Playwright Chromium headless',
  testedProducts: results.length,
  results,
  conclusionGuide: 'Check whether the browser-rendered body text contains both current and struck-through/original price labels. Screenshots are attached as a short-lived workflow artifact for visual review.',
};
await writeFile('artifacts/shopee-visual/report.json', JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
