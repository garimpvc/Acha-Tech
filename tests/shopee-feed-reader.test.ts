import { describe, expect, it } from 'vitest';
import { readShopeeFeedBatch, auditCachedShopeeItemPrice } from '../src/shopee-feed-reader.ts';
import { isShopeeFeedCacheFresh, resolveShopeeDisplayPrices, resolveShopeeFeedSavedAt, shopeeAuditLogLevel } from '../src/shopee-feed-pricing.ts';
import type { ShopeeClient } from '../src/shopee.ts';

describe('readShopeeFeedBatch', () => {
  it('persiste e reutiliza a chave seller-aware para continuar o checkpoint', async () => {
    const queries: string[] = [];
    const page = Array.from({ length: 500 }, () => ({
      columns: JSON.stringify({
        itemid: '123',
        price: '39.99',
        sale_price: '29.99',
        discount_percentage: 25,
        product_link: 'https://shopee.com.br/product/456/123',
      }),
    }));
    const fakeClient = {
      gql: async (query: string) => {
        queries.push(query);
        return { sample: { rows: queries.length === 1 ? page : [] } };
      },
    } as unknown as ShopeeClient;
    const catalogKey = '123:456';
    const allowedItemIds = new Set(['123']);

    const first = await readShopeeFeedBatch(
      fakeClient, 'feed-A', null, null, null,
      '2026-12-23T18:00:00.000Z', allowedItemIds, 500, catalogKey,
    );

    expect(first.checkpoint).toMatchObject({
      feedId: 'feed-A',
      nextOffset: 500,
      complete: false,
      catalogKey,
    });

    // Mesmo incompleto, o lote já contém linhas oficiais que podem ser auditadas.
    const savedAt = resolveShopeeFeedSavedAt(first.checkpoint.complete, first.cache.updatedAt);
    expect(isShopeeFeedCacheFresh(savedAt, new Date('2026-12-23T18:00:00.000Z'), 2)).toBe(true);
    const liveClient = {
      productOffers: async () => [{
        itemId: '123', shopId: '456', priceMin: '29.99', priceMax: '29.99', priceDiscountRate: 25,
      }],
    } as unknown as ShopeeClient;
    const partialAudit = await auditCachedShopeeItemPrice(liveClient, first.cache, '123', '456', new Date('2026-12-23T18:00:00.000Z'), 2);
    expect(partialAudit).toMatchObject({ status: 'verified', verification: { verified: true, discount: 25 } });

    const second = await readShopeeFeedBatch(
      fakeClient, 'feed-A', null, first.checkpoint, first.cache,
      '2026-12-23T18:01:00.000Z', allowedItemIds, 500, catalogKey,
    );

    expect(queries).toHaveLength(2);
    expect(queries[0]).toContain('offset: 0');
    expect(queries[1]).toContain('offset: 500');
    expect(second.checkpoint).toMatchObject({ nextOffset: 500, complete: true, catalogKey });
  });
});

describe('Shopee audit log level', () => {
  it('treats verified offers with no discount as normal information', () => {
    expect(shopeeAuditLogLevel(true)).toBe('info');
  });

  it('keeps failed or missing verification as a warning', () => {
    expect(shopeeAuditLogLevel(false)).toBe('aviso');
    expect(shopeeAuditLogLevel(undefined)).toBe('aviso');
  });
});

describe('auditCachedShopeeItemPrice', () => {
  const makeCache = (overrides: Record<string, unknown> = {}) => ({
    feedId: 'feed-A',
    updatedAt: '2026-12-24T12:00:00.000Z',
    byItemShopKey: {
      '123:456': {
        itemId: '123',
        shopId: '456',
        scannedAt: '2026-12-24T12:00:00.000Z',
        price: '39.99',
        sale_price: '29.99',
        discount_percentage: 25,
        ...overrides,
      },
    },
    scannedRows: 1,
    acceptedRows: 1,
    invalidRows: 0,
    duplicateItemIds: 0,
  });

  const makeClient = (offer: Record<string, unknown> | null) => ({
    productOffers: async () => offer ? [{ itemId: '123', shopId: '456', ...offer }] : [],
  }) as unknown as ShopeeClient;

  it('registra os valores brutos e classifica uma oferta validada', async () => {
    const result = await auditCachedShopeeItemPrice(makeClient({
      priceMin: '29.99',
      priceMax: '29.99',
      priceDiscountRate: 25,
    }), makeCache(), '123', '456');

    expect(result.status).toBe('verified');
    expect(result.feed).toMatchObject({ price: '39.99', sale_price: '29.99', discount_percentage: 25 });
    expect(result.live).toMatchObject({ priceMin: '29.99', priceMax: '29.99', priceDiscountRate: 25 });
    expect(result.verification).toMatchObject({ verified: true, reason: 'verified', originalPrice: 39.99 });
  });

  it('classifica divergência de preço sem chamar a oferta de verificada', async () => {
    const result = await auditCachedShopeeItemPrice(makeClient({
      priceMin: '31.99',
      priceMax: '31.99',
      priceDiscountRate: 25,
    }), makeCache(), '123', '456');

    expect(result.status).toBe('live-price-mismatch');
    expect(result.verification).toMatchObject({ verified: false, reason: 'live-price-mismatch', originalPrice: null });
  });

  it('classifica divergência percentual', async () => {
    const result = await auditCachedShopeeItemPrice(makeClient({
      priceMin: '29.99',
      priceMax: '29.99',
      priceDiscountRate: 20,
    }), makeCache(), '123', '456');

    expect(result.status).toBe('discount-mismatch');
    expect(result.verification).toMatchObject({ verified: false, reason: 'discount-mismatch' });
  });

  it('identifica ausência de desconto sem liberar preço anterior', async () => {
    const result = await auditCachedShopeeItemPrice(makeClient({
      priceMin: '29.99',
      priceMax: '29.99',
      priceDiscountRate: 0,
    }), makeCache({ price: '29.99', sale_price: '29.99', discount_percentage: 0 }), '123', '456');

    expect(result.status).toBe('no-discount');
    expect(result.verification).toMatchObject({ verified: true, reason: 'no-discount', originalPrice: null });
  });

  it('mantém o desconto oficial da oferta exata quando o Feed não tem a linha', async () => {
    const result = await auditCachedShopeeItemPrice(makeClient({
      priceMin: '29.99',
      priceMax: '39.99',
      priceDiscountRate: 25,
    }), null, '123', '456');

    expect(result).toMatchObject({
      status: 'verified-live-api-rate',
      feed: null,
      live: { priceMin: '29.99', priceMax: '39.99', priceDiscountRate: 25 },
      verification: { currentPrice: 29.99, originalPrice: null, discount: 25, verified: true, reason: 'verified-live-api-rate' },
    });
  });

  it('não associa oferta de outro vendedor quando o Feed está ausente', async () => {
    const result = await auditCachedShopeeItemPrice(makeClient({
      shopId: '999',
      priceMin: '29.99',
      priceMax: '29.99',
      priceDiscountRate: 25,
    }), null, '123', '456');

    expect(result).toMatchObject({ status: 'feed-not-found', feed: null, live: null, verification: null });
  });

  it('não mostra percentual da API quando a oferta sem Feed não informa desconto', async () => {
    const result = await auditCachedShopeeItemPrice(makeClient({
      priceMin: '29.99',
      priceMax: '29.99',
      priceDiscountRate: 0,
    }), null, '123', '456');

    expect(result).toMatchObject({
      status: 'verified-live-api-rate',
      verification: { verified: true, discount: 0, reason: 'no-discount' },
    });
  });

  it('ignora linha vencida do Feed, mas mantém a taxa oficial da oferta exata ao vivo', async () => {
    const result = await auditCachedShopeeItemPrice(
      makeClient({ priceMin: '29.99', priceMax: '29.99', priceDiscountRate: 25 }),
      makeCache(), '123', '456', new Date('2026-12-25T17:00:00.000Z'), 4,
    );
    expect(result).toMatchObject({
      status: 'verified-live-api-rate',
      feed: null,
      verification: { verified: true, originalPrice: null, discount: 25, reason: 'verified-live-api-rate' },
    });
  });

  it('identifica quando a oferta não aparece na consulta ao vivo', async () => {
    const result = await auditCachedShopeeItemPrice(makeClient(null), makeCache(), '123', '456');
    expect(result).toMatchObject({ status: 'live-offer-not-found', live: null, verification: null });
  });

  it('mantém desconto confirmado e oculta preço anterior quando o Feed contém múltiplas variações', async () => {
    const result = await auditCachedShopeeItemPrice(makeClient({
      priceMin: '29.99',
      priceMax: '29.99',
      priceDiscountRate: 25,
    }), makeCache({ model_ids: '[101,102]' }), '123', '456');

    expect(result.status).toBe('verified');
    expect(result.verification).toMatchObject({
      verified: true,
      reason: 'verified',
      originalPrice: null,
      discount: 25,
    });
  });

  it('não associa a oferta ao produto quando a loja retornada é diferente', async () => {
    const result = await auditCachedShopeeItemPrice(makeClient({
      shopId: '999',
      priceMin: '29.99',
      priceMax: '29.99',
      priceDiscountRate: 25,
    }), makeCache(), '123', '456');

    expect(result).toMatchObject({
      status: 'live-offer-not-found',
      live: null,
      verification: null,
    });
  });

  it('bloqueia percentual isolado da API quando o Feed não é localizado', () => {
    expect(resolveShopeeDisplayPrices(37, null)).toEqual({
      originalPrice: null,
      discount: 0,
    });
    expect(resolveShopeeDisplayPrices(37, {
      currentPrice: 29.99,
      originalPrice: null,
      discount: 0,
      verified: false,
      reason: 'discount-mismatch',
    })).toEqual({
      originalPrice: null,
      discount: 0,
    });
  });

  it('não inventa preço anterior quando a validação confirma ausência de desconto', () => {
    expect(resolveShopeeDisplayPrices(0, {
      currentPrice: 29.99,
      originalPrice: null,
      discount: 0,
      verified: true,
      reason: 'no-discount',
    })).toEqual({
      originalPrice: null,
      discount: 0,
    });
  });

});
