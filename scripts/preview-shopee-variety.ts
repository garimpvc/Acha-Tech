import { readFile, mkdir, writeFile } from 'node:fs/promises';
import type { Config } from '../src/types.ts';
import { ShopeeClient } from '../src/shopee.ts';
import { refreshCatalog } from '../src/catalog.ts';

const required = ['SHOPEE_APP_ID', 'SHOPEE_SECRET'] as const;
for (const name of required) {
  if (!process.env[name]?.trim()) throw new Error(`Configuração ausente: ${name}. Nenhuma publicação foi feita.`);
}

const raw = await readFile('config/acha-tech.json', 'utf8');
const config = JSON.parse(raw) as Config;
// A prévia é exclusiva do canal Geral; Infantil não participa desta consulta.
config.nichos = config.nichos.filter((n) => n.id !== 'infantil');
const client = new ShopeeClient(process.env.SHOPEE_APP_ID!, process.env.SHOPEE_SECRET!);

console.log('Iniciando descoberta Shopee somente leitura. Telegram não é utilizado.');
console.log(`Nichos: ${config.nichos.map((n) => n.id).join(', ')}`);
const result = await refreshCatalog(client, config, new Date());
const lines: string[] = [
  '# Prévia de variedade Shopee — somente leitura',
  '',
  `Consultas realizadas: ${result.queries}`,
  `Ofertas recebidas antes dos filtros: ${result.found}`,
  `Produtos únicos aprovados nos filtros: ${result.products.length}`,
  `Falhas de consulta: ${result.errors.length}`,
  '',
];

for (const niche of config.nichos) {
  const products = result.products.filter((p) => p.niche === niche.id);
  lines.push(`## ${niche.nome} (${products.length} produtos)`);
  for (const p of products.slice(0, 20)) {
    lines.push(`- ${p.name} | R$ ${p.price?.toFixed(2) ?? 'sem preço'} | nota ${p.rating ?? 'n/d'} | vendas ${p.sales} | comissão ${(p.commissionRate * 100).toFixed(1)}% | item ${p.itemId}`);
  }
  if (!products.length) lines.push('- Nenhum produto aprovado nesta rodada.');
  lines.push('');
}
if (result.errors.length) {
  lines.push('## Consultas com falha');
  for (const error of result.errors) lines.push(`- ${error}`);
}
lines.push('', 'Nenhuma mensagem foi enviada ao Telegram; nenhum estado do bot foi alterado.');
await mkdir('artifacts', { recursive: true });
await writeFile('artifacts/preview-shopee-variety.md', lines.join('\n'), 'utf8');
console.log(lines.join('\n'));
console.log('Relatório salvo em artifacts/preview-shopee-variety.md.');
