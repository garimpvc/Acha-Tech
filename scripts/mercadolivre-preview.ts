import { resolveMercadoLivreAffiliateShortLink, type MercadoLivreLinkFetch } from '../src/mercadolivre-short-link.ts';
import { buildCaption, pickHook } from '../src/copy.ts';

export interface MercadoLivrePreviewInput {
  affiliateUrl: string;
  name: string;
  price?: number | null;
  originalPrice?: number | null;
  rating?: number | null;
  sales?: number;
  niche?: string;
}

export interface MercadoLivrePreview {
  affiliateUrl: string;
  productUrl: string;
  name: string;
  price: number | null;
  originalPrice: number | null;
  caption: string;
  buttonUrl: string;
}

/** Prepara uma oferta para conferência; não envia nada ao Telegram nem altera filas. */
export async function prepareMercadoLivrePreview(
  input: MercadoLivrePreviewInput,
  fetcher: MercadoLivreLinkFetch = fetch,
): Promise<MercadoLivrePreview> {
  const name = input.name.trim();
  if (!name) throw new Error('Informe o nome do produto.');

  const price = input.price ?? null;
  const originalPrice = input.originalPrice ?? null;
  if (price !== null && (!Number.isFinite(price) || price <= 0)) {
    throw new Error('O preço atual precisa ser maior que zero.');
  }
  if (originalPrice !== null && (!Number.isFinite(originalPrice) || originalPrice <= 0)) {
    throw new Error('O preço anterior precisa ser maior que zero.');
  }
  if (price !== null && originalPrice !== null && originalPrice <= price) {
    throw new Error('O preço anterior precisa ser maior que o preço atual.');
  }
  if (input.rating != null && (!Number.isFinite(input.rating) || input.rating < 0 || input.rating > 5)) {
    throw new Error('A avaliação precisa estar entre 0 e 5.');
  }
  if (input.sales != null && (!Number.isInteger(input.sales) || input.sales < 0)) {
    throw new Error('A quantidade de vendas precisa ser um inteiro não negativo.');
  }

  const resolved = await resolveMercadoLivreAffiliateShortLink(input.affiliateUrl, fetcher);
  const discount = price !== null && originalPrice !== null
    ? Math.round((1 - price / originalPrice) * 100)
    : 0;
  const niche = input.niche?.trim() || 'geral';
  const caption = buildCaption({
    hook: pickHook(niche, 0),
    name,
    price,
    originalPrice,
    discount,
    rating: input.rating ?? null,
    sales: input.sales ?? 0,
    link: resolved.affiliateUrl,
  });

  return {
    affiliateUrl: resolved.affiliateUrl,
    productUrl: resolved.productUrl,
    name,
    price,
    originalPrice,
    caption,
    // O botão usa o link especial original para preservar o rastreamento de afiliado.
    buttonUrl: resolved.affiliateUrl,
  };
}

function readArgs(argv: string[]): Record<string, string> {
  const values: Record<string, string> = {};
  for (const arg of argv) {
    if (!arg.startsWith('--')) continue;
    const index = arg.indexOf('=');
    if (index > 2) values[arg.slice(2, index)] = arg.slice(index + 1);
  }
  return values;
}

function numberArg(value: string | undefined): number | null {
  if (value === undefined || value === '') return null;
  const raw = value.replace(/R\$\s?/i, '').trim();
  const normalized = raw.includes(',') ? raw.replace(/\./g, '').replace(',', '.') : raw;
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) throw new Error(`Número inválido: ${value}`);
  return parsed;
}

async function main() {
  const args = readArgs(process.argv.slice(2));
  if (!args.link || !args.nome) {
    throw new Error(
      'Uso: npx tsx scripts/mercadolivre-preview.ts --link=https://meli.la/... --nome="Produto" [--preco=52,90] [--preco-anterior=78,99] [--avaliacao=4.6] [--vendas=50000] [--nicho=infantil]',
    );
  }

  const preview = await prepareMercadoLivrePreview({
    affiliateUrl: args.link,
    name: args.nome,
    price: numberArg(args.preco),
    originalPrice: numberArg(args['preco-anterior']),
    rating: numberArg(args.avaliacao),
    sales: numberArg(args.vendas) ?? undefined,
    niche: args.nicho,
  });

  process.stdout.write(
    [
      'PRÉVIA — NÃO PUBLICADA',
      '',
      `Produto: ${preview.name}`,
      `Destino conferido: ${preview.productUrl}`,
      `Link de afiliado preservado: ${preview.affiliateUrl}`,
      '',
      preview.caption,
      '',
      'Nenhuma mensagem foi enviada ao Telegram.',
    ].join('\\n') + '\\n',
  );
}

if (process.argv[1]?.endsWith('mercadolivre-preview.ts')) {
  main().catch((error: unknown) => {
    process.stderr.write(`Erro: ${error instanceof Error ? error.message : String(error)}\\n`);
    process.exitCode = 1;
  });
}
