import { describe, expect, it } from 'vitest';
import { isShopeeFeedCacheFresh, resolveShopeeDisplayPrices, verifyShopeeFeedPrices } from '../src/shopee-feed-pricing.ts';
describe('Validação isolada de preços do feed FULL Shopee', () => {
  it('libera preço anterior quando feed e consulta ao vivo coincidem', () => {
    expect(verifyShopeeFeedPrices({ price: '39.99', sale_price: '22.99', discount_percentage: 43, model_ids: '', model_names: '' }, { priceMin: '22.99', priceMax: '22.99', priceDiscountRate: 43 })).toEqual({ currentPrice: 22.99, originalPrice: 39.99, discount: 43, verified: true, reason: 'verified' });
  });
  it('não libera preço anterior para produto com vários modelos', () => {
    const result = verifyShopeeFeedPrices({ price: '50', sale_price: '30', discount_percentage: 40, model_ids: '11,12', model_names: 'P,M' }, { priceMin: '30', priceMax: '30', priceDiscountRate: 40 });
    expect(result.originalPrice).toBeNull(); expect(result.reason).toBe('multiple-models');
  });
  it('reconhece IDs de modelos quando o campo vem como array JSON', () => {
    const result = verifyShopeeFeedPrices({ price: '70', sale_price: '32.70', discount_percentage: 47, model_ids: '[11,12]' }, { priceMin: '32.70', priceMax: '32.70', priceDiscountRate: 47 });
    expect(result.originalPrice).toBeNull(); expect(result.reason).toBe('multiple-models');
  });
  it('não libera preço anterior quando a oferta ao vivo tem faixa de preços', () => {
    const result = verifyShopeeFeedPrices({ price: '70', sale_price: '32.70', discount_percentage: 47, model_ids: '11,12' }, { priceMin: '32.70', priceMax: '38.99', priceDiscountRate: 47 });
    expect(result.originalPrice).toBeNull(); expect(result.reason).toBe('live-price-mismatch'); expect(result.currentPrice).toBe(32.70);
  });
  it('usa o preço atual ao vivo quando ele diverge do feed e oculta o anterior', () => {
    const result = verifyShopeeFeedPrices({ price: '39.99', sale_price: '22.99', discount_percentage: 43 }, { priceMin: '15.99', priceMax: '15.99', priceDiscountRate: 60 });
    expect(result).toEqual({ currentPrice: 15.99, originalPrice: null, discount: 60, verified: false, reason: 'live-price-mismatch' });
  });
  it('não libera preço anterior se o percentual oficial divergir', () => {
    const result = verifyShopeeFeedPrices({ price: '39.99', sale_price: '22.99', discount_percentage: 42 }, { priceMin: '22.99', priceMax: '22.99', priceDiscountRate: 43 });
    expect(result.originalPrice).toBeNull(); expect(result.reason).toBe('discount-mismatch');
  });
  it('não inventa preço anterior para item sem promoção', () => {
    const result = verifyShopeeFeedPrices({ price: '49.90', sale_price: '49.90', discount_percentage: 0 }, { priceMin: '49.90', priceMax: '49.90', priceDiscountRate: 0 });
    expect(result.originalPrice).toBeNull(); expect(result.reason).toBe('no-discount');
  });
  it('rejeita campos ausentes ou inválidos', () => {
    const result = verifyShopeeFeedPrices({ price: null, sale_price: '22.99', discount_percentage: 43 }, { priceMin: '22.99', priceMax: '22.99', priceDiscountRate: 43 });
    expect(result.originalPrice).toBeNull(); expect(result.reason).toBe('invalid-price');
  });
});

describe('Exibição independente do desconto e do preço anterior', () => {
  it('mantém o percentual da API ao vivo quando o Feed não tem correspondência', () => {
    expect(resolveShopeeDisplayPrices(35, null)).toEqual({ originalPrice: null, discount: 35 });
  });
  it('mantém o percentual ao vivo e oculta o preço anterior quando o Feed diverge', () => {
    const feed = verifyShopeeFeedPrices(
      { price: '39.99', sale_price: '22.99', discount_percentage: 43 },
      { priceMin: '22.99', priceMax: '22.99', priceDiscountRate: 35 },
    );
    expect(resolveShopeeDisplayPrices(35, feed)).toEqual({ originalPrice: null, discount: 35 });
  });
  it('só libera o preço anterior com confirmação completa do Feed', () => {
    const feed = verifyShopeeFeedPrices(
      { price: '39.99', sale_price: '22.99', discount_percentage: 43 },
      { priceMin: '22.99', priceMax: '22.99', priceDiscountRate: 43 },
    );
    expect(resolveShopeeDisplayPrices(43, feed)).toEqual({ originalPrice: 39.99, discount: 43 });
  });
  it('não inventa desconto se a própria API ao vivo não informa percentual', () => {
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
