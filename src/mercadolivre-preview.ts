import { resolveMercadoLivreAffiliateShortLink, type MercadoLivreLinkFetch } from './mercadolivre-short-link.ts';
import { buildCaption, pickHook } from './copy.ts';
import { fetchMercadoLivreProductApi, parseMercadoLivreProductHtml } from './mercadolivre-product.ts';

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

const SAFE_HOSTS = new Set(['meli.la', 'mercadolivre.com.br']);
const safeMercadoLivreUrl = (url: URL) => url.protocol === 'https:' &&
  (!url.port || url.port === '443') && !url.username && !url.password &&
  (SAFE_HOSTS.has(url.hostname.toLowerCase()) || url.hostname.toLowerCase().endsWith('.mercadolivre.com.br'));
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/**
 * Resolve a página social pública sem ID MLB com GET simples.
 * Não envia cookies, não imita navegador e não segue redirecionamentos automaticamente.
 */
async function fetchPublicSocialLandingPage(
  affiliateUrl: string,
  fetcher: MercadoLivreLinkFetch,
): Promise<{ productUrl: string; html: string }> {
  let current = new URL(affiliateUrl);
  if (!safeMercadoLivreUrl(current)) throw new Error('Use um link HTTPS oficial do Mercado Livre.');
  for (let hop = 0; hop <= 5; hop++) {
    if (!safeMercadoLivreUrl(current)) throw new Error('O redirecionamento saiu dos domínios oficiais permitidos.');
    const response = await fetcher(current.toString(), {
      method: 'GET',
      redirect: 'manual',
      headers: { accept: 'text/html,application/xhtml+xml' },
      signal: AbortSignal.timeout(12000),
    });
    if (REDIRECTS.has(response.status)) {
      const location = response.headers.get('location');
      if (!location || hop === 5) throw new Error('O link social excedeu os redirecionamentos permitidos.');
      current = new URL(location, current);
      continue;
    }
    if (!response.ok) throw new Error(`Não foi possível abrir a página pública do link (HTTP ${response.status}).`);
    if (!current.hostname.toLowerCase().endsWith('mercadolivre.com.br')) {
      throw new Error('O link não terminou em um endereço oficial do Mercado Livre Brasil.');
    }
    const contentType = response.headers.get('content-type') ?? '';
    if (contentType && !contentType.toLowerCase().includes('text/html')) {
      throw new Error('O destino do link não retornou HTML público.');
    }
    const declaredLength = Number(response.headers.get('content-length') ?? 0);
    if (declaredLength > 2_500_000) throw new Error('A página pública excede o limite de tamanho permitido.');
    const html = await response.text();
    if (html.length > 2_500_000) throw new Error('A página pública excede o limite de tamanho permitido.');
    return { productUrl: current.toString(), html };
  }
  throw new Error('Não foi possível abrir a página pública do link.');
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
    if (!message.includes('sem ID do anúncio na URL')) throw error;

    // Fallback limitado a páginas sociais sem ID MLB: usa apenas metadados HTML
    // públicos e mantém o link de afiliado original no botão/legenda.
    const landing = await fetchPublicSocialLandingPage(affiliateUrl, fetcher);
    const data = parseMercadoLivreProductHtml(landing.html);
    if (!data.name.trim() || typeof data.price !== 'number' || !Number.isFinite(data.price) || data.price <= 0) {
      throw new Error('A página social não forneceu título e preço atual suficientes para gerar a prévia.');
    }
    const originalPrice = typeof data.originalPrice === 'number' && data.originalPrice > data.price
      ? data.originalPrice : null;
    const discount = originalPrice !== null ? Math.round((1 - data.price / originalPrice) * 100) : 0;
    const rating = typeof data.rating === 'number' && data.rating >= 0 && data.rating <= 5 ? data.rating : null;
    const sales = typeof data.sales === 'number' && Number.isFinite(data.sales) ? data.sales : null;
    const niche = data.niche ?? 'geral';
    const originalAffiliateUrl = affiliateUrl.trim();
    const caption = buildCaption({
      hook: pickHook(niche, 0), name: data.name, price: data.price, originalPrice, discount,
      rating, sales: sales ?? 0, link: originalAffiliateUrl,
    });
    return {
      affiliateUrl: originalAffiliateUrl, productUrl: landing.productUrl, name: data.name,
      price: data.price, originalPrice, caption, buttonUrl: originalAffiliateUrl,
      rating, sales, niche, image: data.image,
      diagnostics: [
        'Prévia baseada em metadados HTML públicos de uma página social, sem ID MLB e sem validação pela API oficial.',
        'Confirme manualmente se o produto e o preço correspondem ao link antes de aprovar qualquer publicação.',
      ],
    };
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
