import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';
import { catalogLimitForNiche } from '../src/catalog.ts';

describe('Capacidade do catálogo por nicho', () => {
  const config = loadConfig();

  it('mantém estoque infantil para cobrir cinco dias no teto diário configurado', () => {
    expect(catalogLimitForNiche('infantil', config)).toBe(
      config.disparo.tetoDiarioPorCanal * config.disparo.naoRepetirProdutoPorDias,
    );
    expect(catalogLimitForNiche('infantil', config)).toBe(335);
  });

  it('não altera o limite configurado dos demais nichos', () => {
    expect(catalogLimitForNiche('organizacao', config)).toBe(config.catalogo.maximoPorNicho);
    expect(catalogLimitForNiche('cozinha', config)).toBe(config.catalogo.maximoPorNicho);
    expect(catalogLimitForNiche('decoracao', config)).toBe(config.catalogo.maximoPorNicho);
  });

  it('não reduz um limite infantil que já tenha sido configurado acima da capacidade calculada', () => {
    const expanded = structuredClone(config);
    expanded.catalogo.maximoPorNicho = 400;
    expect(catalogLimitForNiche('infantil', expanded)).toBe(400);
  });
});
