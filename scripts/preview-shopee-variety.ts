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

// Algumas buscas pontuais da API podem responder "System Error" mesmo após
// os retries do cliente. A prévia tenta termos equivalentes, sem alterar
// o filtro/classificador do nicho nem os dados usados pelo bot em produção.
const FALLBACKS: Record<string, string[]> = {
  'porta objetos': ['porta organizador', 'organizador multiuso'],
  'pote hermetico': ['potes hermeticos cozinha', 'pote hermetico organizador'],
  'acessorio gamer': ['acessorios para setup gamer', 'suporte gamer'],
  'importacao direta': ['produto importado', 'importado da china'],
  'loja internacional': ['produto importado', 'acessorio importado'],
  'envio internacional': ['eletronico importado', 'utilidade importada'],
  'global store': ['moda importada', 'papelaria importada'],
  'importado': ['produto importado original', 'acessorio importado'],
  'importada': ['beleza importada', 'decoracao importada'],
};
let fallbackAttempts = 0;
const fallbackFailures: string[] = [];

class PreviewShopeeClient extends ShopeeClient {
  override async productOffers(opts: Parameters<ShopeeClient['productOffers']>[0]) {
    try {
      return await super.productOffers(opts);
    } catch (primaryError) {
      const alternatives = opts.keyword ? FALLBACKS[opts.keyword] ?? [] : [];
      if (!alternatives.length) throw primaryError;
      const failures: string[] = [];
      for (const keyword of alternatives) {
        fallbackAttempts++;
        try {
          const offers = await super.productOffers({ ...opts, keyword });
          console.log(`Busca alternativa: "${opts.keyword}" → "${keyword}" / ordenação ${opts.sortType ?? 'padrão'} / ${offers.length} oferta(s).`);
          return offers;
        } catch (error) {
          failures.push(`"${keyword}": ${(error as Error).message}`);
        }
      }
      fallbackFailures.push(`"${opts.keyword}" falhou (${(primaryError as Error).message}); alternativas: ${failures.join('; ')}`);
      throw primaryError;
    }
  }
}

const client = new PreviewShopeeClient(process.env.SHOPEE_APP_ID!, process.env.SHOPEE_SECRET!);

console.log('Iniciando descoberta Shopee somente leitura. Telegram não é utilizado.');
console.log(`Nichos: ${config.nichos.map((n) => n.id).join(', ')}`);
const result = await refreshCatalog(client, config, new Date());
const lines: string[] = [
  '# Prévia de variedade Shopee — somente leitura',
  '',
  `Consultas realizadas: ${result.queries + fallbackAttempts}`,
  `Consultas alternativas: ${fallbackAttempts}`,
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
  for (const error of fallbackFailures) lines.push(`- Detalhe das alternativas: ${error}`);
}
lines.push('', 'Nenhuma mensagem foi enviada ao Telegram; nenhum estado do bot foi alterado.');
await mkdir('artifacts', { recursive: true });
await writeFile('artifacts/preview-shopee-variety.md', lines.join('\n'), 'utf8');
console.log(lines.join('\n'));
console.log('Relatório salvo em artifacts/preview-shopee-variety.md.');
