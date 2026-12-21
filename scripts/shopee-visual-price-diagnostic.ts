import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { ShopeeClient } from '../src/shopee.js';

const appId = process.env.SHOPEE_APP_ID;
const secret = process.env.SHOPEE_SECRET;
if (!appId || !secret) throw new Error('Credenciais Shopee ausentes no ambiente de teste.');

const client = new ShopeeClient(appId, secret);
const query = `{ productOfferV2(page: 1, limit: 20) { nodes { itemId productName productLink price priceMin priceMax priceDiscountRate } } }`;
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
      directPdpApiStatus: null as number | null,
      directPdpApiContentType: null as string | null,
      directPdpPriceFields: [] as Array<{ path: string; value: unknown }>,
      directPdpApiExcerpt: '',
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
      // Testa somente o endpoint público de detalhes do produto; não tenta
      // contornar verificações, autenticar ou reutilizar cookies.
      const ids = offer.productLink!.match(/(?:\\/product\\/|\\.i\\.)(\\d+)[\\/\\.](\\d+)/);
      if (ids) {
        const pdpUrl = new URL('https://shopee.com.br/api/v4/pdp/get_pc');
        pdpUrl.searchParams.set('shop_id', ids[1]);
        pdpUrl.searchParams.set('item_id', ids[2]);
        const pdpResponse = await fetch(pdpUrl, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130 Safari/537.36',
            'Accept': 'application/json, text/plain, */*',
            'Referer': 'https://shopee.com.br/',
            'X-Requested-With': 'XMLHttpRequest',
          },
          signal: AbortSignal.timeout(20000),
        });
        entry.directPdpApiStatus = pdpResponse.status;
        entry.directPdpApiContentType = pdpResponse.headers.get('content-type');
        const pdpText = await pdpResponse.text();
        entry.directPdpApiExcerpt = pdpText.slice(0, 500);
        if (pdpResponse.ok) {
          try {
            const payload: unknown = JSON.parse(pdpText);
            const found: Array<{ path: string; value: unknown }> = [];
            const walk = (value: unknown, path = '', depth = 0): void => {
              if (depth > 8 || value === null || typeof value !== 'object') return;
              for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
                const next = path ? `${path}.${key}` : key;
                if (/price|discount|model|tier/i.test(key) && (typeof child === 'string' || typeof child === 'number')) {
                  found.push({ path: next, value: child });
                } else if (child && typeof child === 'object') {
                  walk(child, next, depth + 1);
                }
              }
            };
            walk(payload);
            entry.directPdpPriceFields = found.slice(0, 80);
          } catch {
            entry.directPdpApiExcerpt = 'Resposta HTTP OK, mas o corpo não era JSON: ' + pdpText.slice(0, 350);
          }
        }
      } else {
        entry.directPdpApiExcerpt = 'Não foi possível identificar shop_id/item_id no link da oferta.';
      }

      const response = await page.goto(offer.productLink!,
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
      entry.screenshot = `artifacts/shopee-visual/\${entry.itemId}.png`;
      await page.screenshot({ path: entry.screenshot, fullPage: true, timeout: 30000 }).catch((error) => {
        entry.error = `Screenshot: \${error instanceof Error ? error.message : String(error)}`;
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
