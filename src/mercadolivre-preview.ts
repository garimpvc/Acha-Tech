import { resolveMercadoLivreAffiliateShortLink, type MercadoLivreLinkFetch } from './mercadolivre-short-link.ts';
import { buildCaption, pickHook } from './copy.ts';
import { fetchMercadoLivreProductApi } from './mercadolivre-product.ts';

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
  rating?: number | null;
  sales?: number | null;
  niche?: string;
  image?: string | null;
  diagnostics?: string[];
}

export async function prepareMercadoLivrePreview(
  input: MercadoLivrePreviewInput,
  fetcher: MercadoLivreLinkFetch = fetch,
): Promise<MercadoLivrePreview> {
  const name = input.name.trim();
  if (!name) throw new Error('Informe o nome do produto.');
  const price = input.price ?? null;
  const originalPrice = input.originalPrice ?? null;
  if (price !== null && (!Number.isFinite(price) || price <= 0)) throw new Error('O preço atual precisa ser maior que zero.');
  if (originalPrice !== null && (!Number.isFinite(originalPrice) || originalPrice <= 0)) throw new Error('O preço anterior precisa ser maior que zero.');
  if (price !== null && originalPrice !== null && originalPrice <= price) throw new Error('O preço anterior precisa ser maior que o preço atual.');
  if (input.rating != null && (!Number.isFinite(input.rating) || input.rating < 0 || input.rating > 5)) throw new Error('A avaliação precisa estar entre 0 e 5.');
  if (input.sales != null && (!Number.isInteger(input.sales) || input.sales < 0)) throw new Error('A quantidade de vendas precisa ser um inteiro não negativo.');

  const resolved = await resolveMercadoLivreAffiliateShortLink(input.affiliateUrl, fetcher);
  const discount = price !== null && originalPrice !== null ? Math.round((1 - price / originalPrice) * 100) : 0;
  const niche = input.niche?.trim() || 'geral';
  const caption = buildCaption({
    hook: pickHook(niche, 0), name, price, originalPrice, discount,
    rating: input.rating ?? null, sales: input.sales ?? 0, link: resolved.affiliateUrl,
  });
  return {
    affiliateUrl: resolved.affiliateUrl,
    productUrl: resolved.productUrl,
    name, price, originalPrice, caption,
    buttonUrl: resolved.affiliateUrl,
  };
}

function numberArg(value: string | undefined): number | null {
  if (value === undefined || value.trim() === '') return null;
  const raw = value.replace(/R\$\s?/i, '').trim();
  const normalized = raw.includes(',') ? raw.replace(/\./g, '').replace(',', '.') : raw;
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) throw new Error(`Número inválido: ${value}`);
  return parsed;
}

export function parseMercadoLivrePreviewCommand(text: string): MercadoLivrePreviewInput {
  const body = text.replace(/^\/mlprevia(@\w+)?\s*/i, '');
  const [affiliateUrl, name, price, originalPrice, rating, sales, niche] = body.split('|').map(part => part.trim());
  if (!affiliateUrl || !name) {
    throw new Error('Formato: /mlprevia LINK | NOME | PREÇO | PREÇO ANTERIOR | NOTA | VENDAS | NICHO');
  }
  const salesValue = sales ? Number(sales.replace(/\D/g, '')) : undefined;
  if (sales && (!Number.isInteger(salesValue) || (salesValue ?? -1) < 0)) throw new Error('Informe vendas como número inteiro.');
  return {
    affiliateUrl, name,
    price: numberArg(price),
    originalPrice: numberArg(originalPrice),
    rating: numberArg(rating),
    sales: salesValue,
    niche: niche || 'geral',
  };
}


/** Recebe somente o link especial e tenta ler os dados disponíveis na página pública do anúncio. */
export async function prepareMercadoLivreLinkPreview(
  affiliateUrl: string,
  fetcher: MercadoLivreLinkFetch = fetch,
  mercadoLivreAccessToken?: string,
): Promise<MercadoLivrePreview> {
  let resolved: { affiliateUrl: string; productUrl: string };
  try {
    resolved = await resolveMercadoLivreAffiliateShortLink(affiliateUrl, fetcher);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (message.includes('HTTP 403')) {
      throw new Error('O Mercado Livre bloqueou a resolução automática do link curto (HTTP 403). Não consegui identificar o anúncio usando somente esse link; nenhuma prévia foi gerada.');
    }
    if (message.includes('identificar o anúncio no destino do link curto') || message.includes('sem ID do anúncio na URL')) {
      throw new Error('O link curto abriu uma página intermediária sem identificação do anúncio. Não consegui identificar o produto usando somente esse link; nenhuma prévia foi gerada.');
    }
    throw error;
  }
  const apiResult = await fetchMercadoLivreProductApi(resolved.productUrl, fetcher, mercadoLivreAccessToken);
  const data = apiResult.data;
  const diagnostics: string[] = apiResult.diagnostic ? [apiResult.diagnostic] : [];
  if (!data) throw new Error(apiResult.diagnostic ?? 'A API oficial não retornou dados do anúncio. Nenhuma prévia foi gerada.');
  const name = data.name;
  const price = data.price;
  if (typeof name !== 'string' || !name.trim()) throw new Error('A API oficial do Mercado Livre não forneceu o título do anúncio. Nenhuma prévia foi gerada.');
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) throw new Error('A API oficial do Mercado Livre não forneceu um preço atual válido. Nenhuma prévia foi gerada.');
  const rawOriginalPrice = data.originalPrice;
  const originalPrice = typeof rawOriginalPrice === 'number' && Number.isFinite(rawOriginalPrice) && rawOriginalPrice > price ? rawOriginalPrice : null;
  const discount = originalPrice !== null ? Math.round((1 - price / originalPrice) * 100) : 0;
  const rating = typeof data.rating === 'number' && Number.isFinite(data.rating) && data.rating >= 0 && data.rating <= 5
    ? data.rating : null;
  const sales = data.sales ?? null;
  const niche = data.niche ?? 'geral';
  const caption = buildCaption({ hook: pickHook(niche, 0), name, price, originalPrice, discount, rating, sales: sales ?? 0, link: resolved.affiliateUrl });
  return {
    affiliateUrl: resolved.affiliateUrl, productUrl: resolved.productUrl, name,
    price, originalPrice, caption, buttonUrl: resolved.affiliateUrl,
    rating, sales, niche, image: data.image, diagnostics,
  };
}
