import { readFile, mkdir, writeFile } from 'node:fs/promises';
import type { Config, Niche } from '../src/types.ts';
import { matchesNiche, normalizeOffer, passesFilters } from '../src/catalog.ts';
import { ShopeeClient, type RawOffer } from '../src/shopee.ts';

for (const name of ['SHOPEE_APP_ID', 'SHOPEE_SECRET'] as const) {
  if (!process.env[name]?.trim()) throw new Error(`Configuração ausente: ${name}. Nenhuma publicação foi feita.`);
}
const config = JSON.parse(await readFile('config/acha-tech.json', 'utf8')) as Config;
const client = new ShopeeClient(process.env.SHOPEE_APP_ID!, process.env.SHOPEE_SECRET!);
const now = new Date().toISOString();
const activeNiches = config.nichos.filter((n) => n.ativo);
const configuredTermCount = activeNiches.reduce((sum, niche) => sum + niche.palavrasChave.length, 0);
// Amostra estratificada para validar a API sem exceder o tempo do GitHub Actions.
// Três termos por nicho geral e cinco no Infantil, com amostra direcionada para brinquedos, fraldas e descobertas.
const tasks: Array<{ niche: Niche; keyword: string }> = [];
for (const niche of activeNiches) {
  const sampleIndexes = niche.id === 'infantil'
    ? [0, 3, 7, 8, 9]
    : niche.id === 'descobertas'
      ? [0, 1, 2]
      : [0, Math.floor((niche.palavrasChave.length - 1) / 2), niche.palavrasChave.length - 1];
  const indexes = new Set(sampleIndexes.filter((index) => index < niche.palavrasChave.length));
  for (const index of indexes) tasks.push({ niche, keyword: niche.palavrasChave[index] });
}
type Row = { niche: string; keyword: string; sortType: number; returned: number; valid: number; filterPass: number; strictMatch: number; samples: string[]; error?: string };
const rows: Row[] = [];
const seen = new Set<string>();
const origins = new Map<string, Set<string>>();
let returnedTotal = 0, filterTotal = 0, strictTotal = 0, errors = 0;
console.log(`Auditoria somente leitura: amostra de ${tasks.length} termos dentre ${configuredTermCount} configurados, incluindo Geral e Infantil.`);
for (const { niche, keyword } of tasks) {
  for (const sortType of [2, 5]) {
    const row: Row = { niche: niche.id, keyword, sortType, returned: 0, valid: 0, filterPass: 0, strictMatch: 0, samples: [] };
    try {
      const offers: RawOffer[] = await client.productOffers({ keyword, sortType, limit: Math.min(50, config.catalogo.produtosPorBusca), page: 1 });
      row.returned = offers.length;
      returnedTotal += offers.length;
      for (const offer of offers) {
        const p = normalizeOffer(offer, niche.id, now);
        if (!p) continue;
        row.valid++;
        const key = `${p.itemId}:${p.shopId ?? 'unknown'}`;
        seen.add(key);
        const sourceSet = origins.get(key) ?? new Set<string>();
        sourceSet.add(`${niche.id} / ${keyword}`);
        origins.set(key, sourceSet);
        const filters = niche.id === 'infantil'
          ? { ...config.filtros, precoMinimo: config.filtros.precoMinimoInfantil, precoMaximo: config.filtros.precoMaximoInfantil }
          : config.filtros;
        if (!passesFilters(p, filters)) continue;
        row.filterPass++;
        filterTotal++;
        if (row.samples.length < 3) row.samples.push(`${p.name} | R$ ${p.price?.toFixed(2)} | nota ${p.rating} | vendas ${p.sales}`);
        if (!matchesNiche(p.name, niche)) continue;
        row.strictMatch++;
        strictTotal++;
      }
    } catch (error) {
      row.error = (error as Error).message;
      errors++;
    }
    rows.push(row);
    console.log(`[${niche.id}] ${keyword} | sortType=${sortType} | recebidos=${row.returned} | filtros=${row.filterPass} | regra atual=${row.strictMatch}${row.error ? ` | erro=${row.error}` : ''}`);
    await new Promise((resolve) => setTimeout(resolve, 450));
  }
}
const repeated = [...origins.entries()].filter(([, sources]) => sources.size > 1);
const nicheSummary = tasks.map((t) => t.niche).filter((n, i, a) => a.findIndex((x) => x.id === n.id) === i).map((n) => {
  const list = rows.filter((r) => r.niche === n.id);
  return { id: n.id, terms: list.length / 2, returned: list.reduce((s, r) => s + r.returned, 0), filter: list.reduce((s, r) => s + r.filterPass, 0), strict: list.reduce((s, r) => s + r.strictMatch, 0), errors: list.filter((r) => r.error).length };
});
const lines = [
  '# Auditoria de descoberta Shopee — somente leitura', '',
  `Data UTC: ${now}`, `Termos configurados: ${configuredTermCount}`, `Termos auditados na amostra: ${tasks.length}`, `Termos não consultados nesta amostra: ${configuredTermCount - tasks.length}`, `Consultas executadas: ${rows.length}`,
  `Ofertas recebidas (inclui repetições): ${returnedTotal}`, `Produtos únicos por itemId+shopId: ${seen.size}`,
  `Ocorrências que passam filtros atuais: ${filterTotal}`, `Ocorrências que também correspondem à regra atual do nicho: ${strictTotal}`,
  `Produtos que apareceram em mais de um termo/nicho: ${repeated.length}`, `Falhas de consulta: ${errors}`, '',
  '## Resumo por nicho', '', '| Nicho | Termos | Recebidos | Passam filtros | Regra atual | Falhas |', '|---|---:|---:|---:|---:|---:|',
  ...nicheSummary.map((n) => `| ${n.id} | ${n.terms} | ${n.returned} | ${n.filter} | ${n.strict} | ${n.errors} |`),
  '', '## Resultado por palavra-chave e ordenação', '', '| Nicho | Palavra-chave | Ordenação | Recebidos | Passam filtros | Regra atual | Erro |', '|---|---|---|---:|---:|---:|---|',
  ...rows.map((r) => `| ${r.niche} | ${r.keyword.replace(/\|/g, ' ')} | ${r.sortType === 2 ? 'Mais vendidos' : 'Maior comissão'} | ${r.returned} | ${r.filterPass} | ${r.strictMatch} | ${(r.error ?? '').replace(/\|/g, '/')} |`),
  '', '## Amostras de produtos que passam os filtros atuais (a classificação do nicho é contabilizada separadamente)', '',
  ...rows.filter((r) => r.samples.length).flatMap((r) => [`### ${r.niche} — ${r.keyword} (${r.sortType === 2 ? 'mais vendidos' : 'maior comissão'})`, ...r.samples.map((s) => `- ${s}`), '']),
  '## Repetição entre termos', '', ...repeated.slice(0, 150).map(([key, sources]) => `- ${key}: ${[...sources].join('; ')}`),
  '', 'Nenhuma mensagem foi enviada ao Telegram. Nenhum estado de produção, preço ou desconto foi alterado.'
];
await mkdir('artifacts', { recursive: true });
await writeFile('artifacts/preview-shopee-variety.md', lines.join('\n'), 'utf8');
console.log(`Auditoria concluída: ${returnedTotal} ofertas, ${seen.size} itens únicos, ${errors} falhas.`);
