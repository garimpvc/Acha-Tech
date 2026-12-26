import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Config, Env } from './types.ts';

export function loadConfig(path = resolve(process.cwd(), 'config/acha-tech.json')): Config {
  const raw = JSON.parse(readFileSync(path, 'utf8')) as Config;
  validateConfig(raw);
  return raw;
}

export function validateConfig(c: Config): void {
  const errs: string[] = [];
  const time = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!time.test(c.disparo?.janelaInicio ?? '')) errs.push('disparo.janelaInicio deve ser HH:MM');
  if (!time.test(c.disparo?.janelaFim ?? '')) errs.push('disparo.janelaFim deve ser HH:MM');
  if (!(c.disparo.intervaloMinMinutos > 0)) errs.push('disparo.intervaloMinMinutos deve ser maior que 0');
  if (c.disparo.intervaloMaxMinutos < c.disparo.intervaloMinMinutos) errs.push('intervaloMax deve ser >= intervaloMin');
  if (!(c.disparo.produtosPorRodada >= 1 && c.disparo.produtosPorRodada <= 5)) errs.push('produtosPorRodada entre 1 e 5');
  if (!(Number.isInteger(c.disparo.tetoDiarioPorCanal) && c.disparo.tetoDiarioPorCanal >= 1 && c.disparo.tetoDiarioPorCanal <= 67)) errs.push('tetoDiarioPorCanal deve ser um inteiro entre 1 e 67');
  if (c.filtros.precoMaximo < c.filtros.precoMinimo) errs.push('precoMaximo deve ser >= precoMinimo');
  if (c.filtros.precoMinimoInfantil < 0 || c.filtros.precoMaximoInfantil < c.filtros.precoMinimoInfantil) errs.push('faixa de preço infantil inválida');
  if (c.filtros.precoMaximoInfantil > c.filtros.precoMaximo) errs.push('precoMaximoInfantil deve ser <= precoMaximo');
  if (!Array.isArray(c.nichos) || c.nichos.length === 0) errs.push('cadastre pelo menos um nicho');
  else {
    const ids = c.nichos.map((n) => n.id).sort();
    const expected = ['achadinhos', 'cozinha', 'decoracao', 'descobertas', 'infantil', 'internacionais', 'organizacao'];
    if (new Set(ids).size !== ids.length || ids.join(',') !== expected.join(',')) errs.push('os nichos devem ser exatamente Organização, Cozinha, Decoração, Descobertas, Infantil, Achadinhos e Internacionais, sem duplicatas');
  }
  for (const n of c.nichos ?? []) {
    if (!/^[a-z0-9]+$/.test(n.id)) errs.push(`nicho "${n.id}": id só com letras minúsculas e números`);
    if (!n.palavrasChave?.length) errs.push(`nicho "${n.id}": sem palavras-chave`);
  }
  if (errs.length) throw new Error('Configuração inválida:\n- ' + errs.join('\n- '));
}

const clean = (v: string | undefined): string | null => {
  const t = (v ?? '').trim();
  return t.length ? t : null;
};

export function loadEnv(e: NodeJS.ProcessEnv = process.env): Env {
  const owner = clean(e.TELEGRAM_OWNER_ID);
  return {
    shopeeAppId: clean(e.SHOPEE_APP_ID),
    shopeeSecret: clean(e.SHOPEE_SECRET),
    shopeeFeedId: clean(e.SHOPEE_FEED_ID),
    telegramToken: clean(e.TELEGRAM_BOT_TOKEN),
    telegramOwnerId: owner && /^-?\d+$/.test(owner) ? Number(owner) : null,
    dashboardPassword: clean(e.DASHBOARD_PASSWORD),
    anthropicKey: clean(e.ANTHROPIC_API_KEY),
    demo: e.ACHA_DEMO === '1',
  };
}
