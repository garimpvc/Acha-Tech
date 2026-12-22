import { describe, expect, it } from 'vitest';
import { verifyShopeeFeedPrices } from '../src/shopee-feed-pricing.ts';

describe('Validação isolada de preços do feed FULL Shopee', () => {
  it('libera preço anterior quando feed e consulta ao vivo coincidem', () => {
    expect(verifyShopeeFeedPrices(
      { price: '39.99', sale_price: '22.99', discount_percentage: 43, model_ids: '', model_names: '' },
      { priceMin: '22.99', priceMax: '22.99', priceDiscountRate: 43 },
    )).toEqual({
      currentPrice: 22.99,
      originalPrice: 39.99,
      discount: 43,
      verified: true,
      reason: 'verified',
    });
  });

  it('não libera preço anterior para produto com vários modelos', () => {
    const result = verifyShopeeFeedPrices(
      { price: '50', sale_price: '30', discount_percentage: 40, model_ids: '11,12', model_names: 'P,M' },
      { priceMin: '30', priceMax: '30', priceDiscountRate: 40 },
    );
    expect(result.originalPrice).toBeNull();
    expect(result.reason).toBe('multiple-models');
  });

  it('reconhece IDs de modelos quando o campo vem como array JSON', () => {
    const result = verifyShopeeFeedPrices(
      { price: '70', sale_price: '32.70', discount_percentage: 47, model_ids: '[11,12]' },
      { priceMin: '32.70', priceMax: '32.70', priceDiscountRate: 47 },
    );
    expect(result.originalPrice).toBeNull();
    expect(result.reason).toBe('multiple-models');
  });

  it('não libera preço anterior quando a oferta ao vivo tem faixa de preços', () => {
    const result = verifyShopeeFeedPrices(
      { price: '70', sale_price: '32.70', discount_percentage: 47, model_ids: '11,12' },
      { priceMin: '32.70', priceMax: '38.99', priceDiscountRate: 47 },
    );
    expect(result.originalPrice).toBeNull();
    expect(result.reason).toBe('multiple-models');
  });

  it('não libera preço anterior se o preço atual divergir da consulta ao vivo', () => {
    const result = verifyShopeeFeedPrices(
      { price: '39.99', sale_price: '22.99', discount_percentage: 43 },
      { priceMin: '23.99', priceMax: '23.99', priceDiscountRate: 43 },
    );
    expect(result.originalPrice).toBeNull();
    expect(result.reason).toBe('live-price-mismatch');
  });

  it('não libera preço anterior se o percentual oficial divergir', () => {
    const result = verifyShopeeFeedPrices(
      { price: '39.99', sale_price: '22.99', discount_percentage: 42 },
      { priceMin: '22.99', priceMax: '22.99', priceDiscountRate: 43 },
    );
    expect(result.originalPrice).toBeNull();
    expect(result.reason).toBe('discount-mismatch');
  });

  it('não inventa preço anterior para item sem promoção', () => {
    const result = verifyShopeeFeedPrices(
      { price: '49.90', sale_price: '49.90', discount_percentage: 0 },
      { priceMin: '49.90', priceMax: '49.90', priceDiscountRate: 0 },
    );
    expect(result.originalPrice).toBeNull();
    expect(result.reason).toBe('no-discount');
  });

  it('rejeita campos ausentes ou inválidos', () => {
    const result = verifyShopeeFeedPrices(
      { price: null, sale_price: '22.99', discount_percentage: 43 },
      { priceMin: '22.99', priceMax: '22.99', priceDiscountRate: 43 },
    );
    expect(result.originalPrice).toBeNull();
    expect(result.reason).toBe('invalid-price');
  });
});
