import { describe, expect, it } from 'vitest';
import { buildCaption } from '../src/copy.ts';
import { resetShopeeDisplayPrices, resolveShopeeDisplayPrices } from '../src/shopee-feed-pricing.ts';

describe('Desconto oficial da Shopee', () => {
  it('limpa os valores antigos, mas preserva o percentual oficial ao vivo sem inventar preço anterior', () => {
    const product = { originalPrice: 129.9, discount: 35 };
    resetShopeeDisplayPrices(product);
    expect(product).toEqual({ originalPrice: null, discount: 0 });
    expect(resolveShopeeDisplayPrices(35, null)).toEqual({ originalPrice: null, discount: 35 });
  });

  it('exibe o percentual oficial da API sem linha no Feed e mantém oculto o preço anterior', () => {
    const prices = resolveShopeeDisplayPrices(30, null);
    const caption = buildCaption({
      hook: 'Achado',
      name: 'Brinquedo educativo',
      price: 69.9,
      originalPrice: prices.originalPrice ?? undefined,
      discount: prices.discount,
      link: 'https://s.shopee.com.br/teste',
    });

    expect(caption).toContain('R$ 69,90');
    expect(caption).toContain('30% de desconto');
    expect(caption).not.toContain('De R

  it('não inventa percentual quando a API não informa um desconto válido', () => {
    expect(resolveShopeeDisplayPrices(0, null).discount).toBe(0);
    expect(resolveShopeeDisplayPrices(4, null).discount).toBe(0);
    expect(resolveShopeeDisplayPrices(150, null).discount).toBe(0);
  });

  it('risca somente o preço anterior confirmado e mantém o preço atual normal', () => {
    const caption = buildCaption({
      hook: 'Achado',
      name: 'Produto',
      price: 69.9,
      originalPrice: 99.9,
      discount: 43,
      link: 'https://s.shopee.com.br/teste',
    });

    expect(caption).toContain('<s>De R$ 99,90</s> por R$ 69,90');
    expect(caption).toContain('43% de desconto');
    expect(caption).not.toContain('30% de desconto');
  });

  it('não exibe desconto abaixo do limite mínimo e mantém o preço atual', () => {
    const caption = buildCaption({
      hook: 'Achado',
      name: 'Produto',
      price: 69.9,
      discount: 4,
      link: 'https://s.shopee.com.br/teste',
    });

    expect(caption).toContain('R$ 69,90');
    expect(caption).not.toContain('desconto');
  });
});
);
  });

  it('não inventa percentual quando a API não informa um desconto válido', () => {
    expect(resolveShopeeDisplayPrices(0, null).discount).toBe(0);
    expect(resolveShopeeDisplayPrices(4, null).discount).toBe(0);
    expect(resolveShopeeDisplayPrices(150, null).discount).toBe(0);
  });

  it('risca somente o preço anterior confirmado e mantém o preço atual normal', () => {
    const caption = buildCaption({
      hook: 'Achado',
      name: 'Produto',
      price: 69.9,
      originalPrice: 99.9,
      discount: 43,
      link: 'https://s.shopee.com.br/teste',
    });

    expect(caption).toContain('<s>De R$ 99,90</s> por R$ 69,90');
    expect(caption).toContain('43% de desconto');
    expect(caption).not.toContain('30% de desconto');
  });

  it('não exibe desconto abaixo do limite mínimo e mantém o preço atual', () => {
    const caption = buildCaption({
      hook: 'Achado',
      name: 'Produto',
      price: 69.9,
      discount: 4,
      link: 'https://s.shopee.com.br/teste',
    });

    expect(caption).toContain('R$ 69,90');
    expect(caption).not.toContain('desconto');
  });
});
