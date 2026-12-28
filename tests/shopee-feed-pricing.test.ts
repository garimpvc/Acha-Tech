import { describe, expect, it } from 'vitest';
import { isShopeeFeedCacheFresh, resolveShopeeDisplayPrices, resolveShopeeFeedSavedAt, shouldAttemptShopeeProductPagePriceFallback, verifyShopeeFeedPrices, verifyShopeeLiveOfferDiscount, verifyShopeeProductPagePrice } from '../src/shopee-feed-pricing.ts';

describe('Validação isolada de preços e descontos do Feed FULL Shopee', () => {
  it('preserva um desconto real mesmo com arredondamento da Shopee', () => {
    const result = verifyShopeeFeedPrices(
      { price: '39.99', sale_price: '22.99', discount_percentage: 43, model_ids: '', model_names: '' },
      { priceMin: '22.99', priceMax: '22.99', priceDiscountRate: 43 },
    );
    expect(result).toEqual({ currentPrice: 22.99, originalPrice: 39.99, discount: 43, verified: true, reason: 'verified' });
  });

  it('preserva desconto real de 66% quando preço anterior e atual confirmam o percentual', () => {
    const result = verifyShopeeFeedPrices(
      { price: '49.70', sale_price: '16.90', discount_percentage: 66 },
      { priceMin: '16.90', priceMax: '16.90', priceDiscountRate: 66 },
    );
    expect(result).toMatchObject({ originalPrice: 49.70, discount: 66, verified: true, reason: 'verified' });
  });

  it('confirma desconto atual da API quando o sale_price do Feed está defasado, mas o preço anterior fecha a matemática', () => {
    const result = verifyShopeeFeedPrices(
      { price: '149.90', sale_price: '119.99', discount_percentage: 20, model_ids: '209622541329' },
      { priceMin: '99.90', priceMax: '99.90', priceDiscountRate: 33 },
    );
    expect(result).toMatchObject({
      currentPrice: 99.90,
      originalPrice: 149.90,
      discount: 33,
      verified: true,
      reason: 'verified-live-api',
    });
  });

  it('confirma desconto da API quando o Feed repete preço e sale_price, mas o preço anterior fecha a matemática', () => {
    const result = verifyShopeeFeedPrices(
      { price: '859', sale_price: '859', discount_percentage: 45, model_ids: '1|2|3|4|5', model_names: 'Azul|Rosa|Branco|Cedro|Off White' },
      { priceMin: '472.45', priceMax: '549.76', priceDiscountRate: 45 },
    );
    expect(result).toMatchObject({ currentPrice: 472.45, originalPrice: null, discount: 45, verified: true, reason: 'verified-live-api' });
  });

  it('confirma desconto atual mesmo quando sale_price antigo do Feed está abaixo do preço ao vivo', () => {
    const result = verifyShopeeFeedPrices(
      { price: '259.90', sale_price: '79.90', discount_percentage: 69, model_ids: '179708634648' },
      { priceMin: '89.90', priceMax: '89.90', priceDiscountRate: 65 },
    );
    expect(result).toMatchObject({ currentPrice: 89.90, originalPrice: 259.90, discount: 65, verified: true, reason: 'verified-live-api' });
  });

  it('mantém bloqueio quando a taxa da API não fecha com o preço anterior do Feed', () => {
    const result = verifyShopeeFeedPrices(
      { price: '149.90', sale_price: '119.99', discount_percentage: 20 },
      { priceMin: '99.90', priceMax: '99.90', priceDiscountRate: 25 },
    );
    expect(result).toMatchObject({ originalPrice: null, discount: 0, verified: false, reason: 'live-price-mismatch' });
  });

  it('mostra percentual validado pela API, mas oculta preço anterior com variações', () => {
    const result = verifyShopeeFeedPrices(
      { price: '149.90', sale_price: '119.99', discount_percentage: 20, model_ids: '1,2' },
      { priceMin: '99.90', priceMax: '109.90', priceDiscountRate: 33 },
    );
    expect(result).toMatchObject({ originalPrice: null, discount: 33, verified: true, reason: 'verified-live-api' });
  });

  it('aceita percentual da API em formato decimal', () => {
    const result = verifyShopeeFeedPrices(
      { price: '100', sale_price: '80', discount_percentage: 20 },
      { priceMin: '80', priceMax: '80', priceDiscountRate: 0.2 },
    );
    expect(result).toMatchObject({ originalPrice: 100, discount: 20, verified: true });
  });

  it('interpreta taxa inteira de 1 como 1%, não como 100%', () => {
    const result = verifyShopeeFeedPrices(
      { price: '100', sale_price: '99', discount_percentage: 1 },
      { priceMin: '99', priceMax: '99', priceDiscountRate: 1 },
    );
    expect(result).toMatchObject({ originalPrice: null, discount: 0, verified: true, reason: 'no-discount' });
  });

  it('mantém o desconto confirmado, mas oculta preço anterior em produto com vários modelos', () => {
    const result = verifyShopeeFeedPrices(
      { price: '50', sale_price: '30', discount_percentage: 40, model_ids: '11,12', model_names: 'P,M' },
      { priceMin: '30', priceMax: '30', priceDiscountRate: 40 },
    );
    expect(result).toMatchObject({ originalPrice: null, discount: 40, verified: true, reason: 'verified' });
  });

  it('reconhece IDs de modelos quando o campo vem como array JSON', () => {
    const result = verifyShopeeFeedPrices(
      { price: '70', sale_price: '32.70', discount_percentage: 53, model_ids: '[11,12]' },
      { priceMin: '32.70', priceMax: '32.70', priceDiscountRate: 53 },
    );
    expect(result).toMatchObject({ originalPrice: null, discount: 53, verified: true, reason: 'verified' });
  });

  it('aceita desconto confirmado na menor faixa e oculta preço anterior quando há variações', () => {
    const result = verifyShopeeFeedPrices(
      { price: '70', sale_price: '32.70', discount_percentage: 53, model_ids: '11,12' },
      { priceMin: '32.70', priceMax: '38.99', priceDiscountRate: 53 },
    );
    expect(result).toMatchObject({ originalPrice: null, discount: 53, verified: true, reason: 'verified' });
  });

  it('bloqueia preço anterior quando o preço mínimo ao vivo diverge do Feed', () => {
    const result = verifyShopeeFeedPrices(
      { price: '70', sale_price: '32.70', discount_percentage: 53 },
      { priceMin: '29.90', priceMax: '32.70', priceDiscountRate: 53 },
    );
    expect(result).toMatchObject({
      currentPrice: 29.90,
      originalPrice: null,
      discount: 0,
      verified: false,
      reason: 'live-price-mismatch',
    });
  });

  it('não libera desconto quando percentual Feed e API divergem', () => {
    const result = verifyShopeeFeedPrices(
      { price: '39.99', sale_price: '22.99', discount_percentage: 42 },
      { priceMin: '22.99', priceMax: '22.99', priceDiscountRate: 60 },
    );
    expect(result).toMatchObject({ originalPrice: null, discount: 0, verified: false, reason: 'discount-mismatch' });
  });

  it('bloqueia percentual falso quando Feed e API concordam entre si, mas os preços não confirmam', () => {
    const result = verifyShopeeFeedPrices(
      { price: '16.90', sale_price: '16.90', discount_percentage: 66 },
      { priceMin: '16.90', priceMax: '16.90', priceDiscountRate: 66 },
    );
    expect(result).toMatchObject({ originalPrice: null, discount: 0, verified: false, reason: 'discount-math-mismatch' });
  });

  it('bloqueia percentual matematicamente incompatível com os preços', () => {
    const result = verifyShopeeFeedPrices(
      { price: '100', sale_price: '80', discount_percentage: 40 },
      { priceMin: '80', priceMax: '80', priceDiscountRate: 40 },
    );
    expect(result).toMatchObject({ originalPrice: null, discount: 0, verified: false, reason: 'discount-math-mismatch' });
  });

  it('reconhece item sem promoção', () => {
    const result = verifyShopeeFeedPrices(
      { price: '49.90', sale_price: '49.90', discount_percentage: 0 },
      { priceMin: '49.90', priceMax: '49.90', priceDiscountRate: 0 },
    );
    expect(result).toMatchObject({ originalPrice: null, discount: 0, verified: true, reason: 'no-discount' });
  });

  it('rejeita preço atual zero mesmo quando Feed, API e percentual concordam', () => {
    const result = verifyShopeeFeedPrices(
      { price: '100', sale_price: '0', discount_percentage: 100 },
      { priceMin: '0', priceMax: '0', priceDiscountRate: 100 },
    );
    expect(result).toMatchObject({ currentPrice: 0, originalPrice: null, discount: 0, verified: false, reason: 'invalid-price' });
  });

  it('trata campos monetários vazios ou compostos por espaços como inválidos', () => {
    const result = verifyShopeeFeedPrices(
      { price: '100', sale_price: '   ', discount_percentage: '   ' },
      { priceMin: '   ', priceMax: '   ', priceDiscountRate: '  ' },
    );
    expect(result).toMatchObject({ originalPrice: null, discount: 0, verified: false, reason: 'invalid-price' });
  });

  it('rejeita campos ausentes ou inválidos sem exibir desconto', () => {
    const result = verifyShopeeFeedPrices(
      { price: null, sale_price: '22.99', discount_percentage: 43 },
      { priceMin: '22.99', priceMax: '22.99', priceDiscountRate: 43 },
    );
    expect(result).toMatchObject({ originalPrice: null, discount: 0, verified: false, reason: 'invalid-price' });
  });
});

describe('Validação de preço anterior da página oficial Shopee', () => {
  it('confirma desconto quando o preço extraído da página fecha com preço e taxa da API', () => {
    expect(verifyShopeeProductPagePrice('99.90', '149.90', 33)).toMatchObject({
      currentPrice: 99.90, originalPrice: 149.90, discount: 33, verified: true, reason: 'verified-product-page',
    });
  });

  it('bloqueia preço anterior da página quando a matemática não fecha com a API', () => {
    expect(verifyShopeeProductPagePrice('99.90', '149.90', 20)).toMatchObject({
      originalPrice: null, discount: 0, verified: false, reason: 'discount-math-mismatch',
    });
  });

  it('mantém percentual confirmado, mas oculta preço anterior quando há variações', () => {
    expect(verifyShopeeProductPagePrice('472.45', '859', 45, true)).toMatchObject({
      originalPrice: null, discount: 45, verified: true, reason: 'verified-product-page',
    });
  });
});

describe('Exibição do desconto e do preço anterior', () => {
  it('permite taxa oficial da oferta exata sem inventar preço anterior', () => {
    const live = verifyShopeeLiveOfferDiscount({ priceMin: '79.90', priceMax: '89.90', priceDiscountRate: 35 });
    expect(live).toEqual({
      currentPrice: 79.90, originalPrice: null, discount: 35, verified: true, reason: 'verified-live-api-rate',
    });
    expect(resolveShopeeDisplayPrices(35, live)).toEqual({ originalPrice: null, discount: 35 });
  });

  it('bloqueia taxa oficial sem preço atual válido ou sem percentual', () => {
    expect(verifyShopeeLiveOfferDiscount({ priceMin: '0', priceMax: '10', priceDiscountRate: 35 })).toMatchObject({ verified: false, discount: 0 });
    expect(verifyShopeeLiveOfferDiscount({ priceMin: '79.90', priceMax: '89.90', priceDiscountRate: null })).toMatchObject({ verified: false, discount: 0 });
  });

  it('não exibe percentual inferior ao mínimo definido', () => {
    expect(verifyShopeeLiveOfferDiscount({ priceMin: '79.90', priceMax: '89.90', priceDiscountRate: 4 })).toMatchObject({ verified: true, discount: 0, reason: 'no-discount' });
  });

  it('permite percentual quando a página oficial confirma matematicamente a oferta', () => {
    const page = verifyShopeeProductPagePrice('99.90', '149.90', 33);
    expect(resolveShopeeDisplayPrices(33, page)).toEqual({ originalPrice: 149.90, discount: 33 });
  });

  it('oculta desconto da API quando há divergência explícita no Feed', () => {
    const feed = verifyShopeeFeedPrices(
      { price: '39.99', sale_price: '22.99', discount_percentage: 43 },
      { priceMin: '22.99', priceMax: '22.99', priceDiscountRate: 35 },
    );
    expect(resolveShopeeDisplayPrices(35, feed)).toEqual({ originalPrice: null, discount: 0 });
  });

  it('só libera preço anterior e desconto após confirmação completa', () => {
    const feed = verifyShopeeFeedPrices(
      { price: '39.99', sale_price: '22.99', discount_percentage: 43 },
      { priceMin: '22.99', priceMax: '22.99', priceDiscountRate: 43 },
    );
    expect(resolveShopeeDisplayPrices(43, feed)).toEqual({ originalPrice: 39.99, discount: 43 });
  });

  it('não inventa desconto quando a API ao vivo informa zero', () => {
    expect(resolveShopeeDisplayPrices(0, null)).toEqual({ originalPrice: null, discount: 0 });
  });
});

describe('Validade do cache do Feed Shopee', () => {
  const now = new Date('2026-12-24T18:00:00.000Z');

  it('aceita cache dentro da janela de atualização', () => {
    expect(isShopeeFeedCacheFresh('2026-12-24T17:30:00.000Z', now, 2)).toBe(true);
  });

  it('rejeita cache vencido, ausente, inválido ou com data futura', () => {
    expect(isShopeeFeedCacheFresh('2026-12-24T15:00:00.000Z', now, 2)).toBe(false);
    expect(isShopeeFeedCacheFresh(null, now, 2)).toBe(false);
    expect(isShopeeFeedCacheFresh('data-inválida', now, 2)).toBe(false);
    expect(isShopeeFeedCacheFresh('2026-12-24T19:00:00.000Z', now, 2)).toBe(false);
  });

  it('rejeita janela de atualização inválida', () => {
    expect(isShopeeFeedCacheFresh('2026-12-24T17:30:00.000Z', now, 0)).toBe(false);
    expect(isShopeeFeedCacheFresh('2026-12-24T17:30:00.000Z', now, -1)).toBe(false);
  });
});


describe('Data de validade do cache durante a varredura do Feed', () => {
  const now = '2026-12-25T12:00:00.000Z';

  it('mantém utilizáveis as linhas já lidas enquanto a varredura parcial continua', () => {
    const savedAt = resolveShopeeFeedSavedAt(false, now);
    expect(savedAt).toBe(now);
    expect(isShopeeFeedCacheFresh(savedAt, new Date(now), 2)).toBe(true);
  });

  it('renova a validade após a conclusão do Feed', () => {
    expect(resolveShopeeFeedSavedAt(true, now)).toBe(now);
  });

  it('não cria validade com timestamp inválido, mesmo após uma leitura', () => {
    expect(resolveShopeeFeedSavedAt(false, 'data-inválida')).toBeNull();
  });
});


describe('Fallback do preço anterior pela página oficial', () => {
  it('tenta a página quando a API exata está disponível e não existe linha no Feed', () => {
    expect(shouldAttemptShopeeProductPagePriceFallback({
      feedPresent: false, liveOfferPresent: true, auditStatus: 'verified-live-api-rate',
    })).toBe(true);
  });

  it('permite fallback para Feed ausente ou vencido, desde que a oferta exata esteja ao vivo', () => {
    expect(shouldAttemptShopeeProductPagePriceFallback({
      feedPresent: false, liveOfferPresent: true, auditStatus: 'feed-not-found',
    })).toBe(true);
    expect(shouldAttemptShopeeProductPagePriceFallback({
      feedPresent: false, liveOfferPresent: true, auditStatus: 'feed-row-stale',
    })).toBe(true);
  });

  it('bloqueia fallback quando existe linha de Feed, inclusive em divergência explícita', () => {
    for (const auditStatus of ['live-price-mismatch', 'discount-mismatch', 'discount-math-mismatch']) {
      expect(shouldAttemptShopeeProductPagePriceFallback({
        feedPresent: true, liveOfferPresent: true, auditStatus,
      })).toBe(false);
    }
  });

  it('não tenta fallback sem confirmação da oferta exata ao vivo', () => {
    expect(shouldAttemptShopeeProductPagePriceFallback({
      feedPresent: false, liveOfferPresent: false, auditStatus: 'feed-not-found',
    })).toBe(false);
  });

  it('mantém preço anterior oculto quando a faixa da oferta indica variações', () => {
    expect(verifyShopeeProductPagePrice('79.90', '100', 20, true)).toMatchObject({
      currentPrice: 79.90, originalPrice: null, discount: 20, verified: true,
    });
  });

  it('só libera o De/por quando o preço extraído da página fecha com a taxa oficial', () => {
    expect(verifyShopeeProductPagePrice('79.90', '100', 20)).toMatchObject({
      currentPrice: 79.90, originalPrice: 100, discount: 20, verified: true,
    });
    expect(verifyShopeeProductPagePrice('79.90', '120', 20)).toMatchObject({
      originalPrice: null, discount: 0, verified: false, reason: 'discount-math-mismatch',
    });
  });
});
