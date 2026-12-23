import { describe, expect, it } from 'vitest';
import { buildCaption } from '../src/copy.ts';

describe('Desconto oficial da Shopee', () => {
  it('exibe percentual da API mesmo sem preço anterior e não inventa preço de referência', () => {
    const caption = buildCaption({
      hook: 'Achado',
      name: 'Brinquedo educativo',
      price: 69.9,
      discount: 30,
      link: 'https://s.shopee.com.br/teste',
    });

    expect(caption).toContain('R$ 69,90');
    expect(caption).toContain('30% de desconto');
    expect(caption).not.toContain('Era:');
    expect(caption).not.toContain('De R$');
  });

  it('mostra preço anterior confirmado em texto normal, sem tachado', () => {
    const caption = buildCaption({
      hook: 'Achado',
      name: 'Produto',
      price: 69.9,
      originalPrice: 99.9,
      discount: 43,
      link: 'https://s.shopee.com.br/teste',
    });

    expect(caption).toContain('De R$ 99,90 por R$ 69,90');
    expect(caption).not.toContain('<s>');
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
