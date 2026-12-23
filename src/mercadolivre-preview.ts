import { resolveMercadoLivreAffiliateShortLink, type MercadoLivreLinkFetch } from './mercadolivre-short-link.ts';
import { buildCaption, pickHook } from './copy.ts';
import { fetchMercadoLivreProductApi, fetchMercadoLivreProductPage, parseMercadoLivreProductHtml } from './mercadolivre-product.ts';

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
  fallbackProductUrl?: string,
  mercadoLivreAccessToken?: string,
): Promise<MercadoLivrePreview> {
  let resolved: { affiliateUrl: string; productUrl: string };
  try {
    resolved = await resolveMercadoLivreAffiliateShortLink(affiliateUrl, fetcher);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const needsFallback = message.includes('HTTP 403') ||
      message.includes('identificar o anúncio no destino do link curto');
    if (!needsFallback) throw error;
    if (!fallbackProductUrl) {
      throw new Error('O link curto não revelou o anúncio. Envie novamente no formato: link de afiliada | link público do produto.');
    }

    // O link público alternativo serve apenas para consultar o anúncio.
    // O link especial original continua sendo o único link da legenda/botão.
    let product: URL;
    try {
      product = new URL(fallbackProductUrl);
    } catch {
      throw new Error('Informe também um link público válido do anúncio do Mercado Livre.');
    }
    const host = product.hostname.toLowerCase();
    if (product.protocol !== 'https:' || product.username || product.password ||
        (product.port && product.port !== '443') ||
        !(host === 'mercadolivre.com.br' || host.endsWith('.mercadolivre.com.br'))) {
      throw new Error('O link alternativo precisa ser HTTPS e pertencer ao domínio oficial mercadolivre.com.br.');
    }
    resolved = { affiliateUrl: affiliateUrl.trim(), productUrl: product.toString() };
  }
  // A API oficial pode fornecer preço, desconto e imagens mesmo quando o HTML público
  // entrega apenas o título ou uma página parcial para acessos automatizados.
  const apiResult = await fetchMercadoLivreProductApi(resolved.productUrl, fetcher, mercadoLivreAccessToken);
  const apiData = apiResult.data;
  const diagnostics: string[] = apiResult.diagnostic ? [apiResult.diagnostic] : [];
  let htmlData: ReturnType<typeof parseMercadoLivreProductHtml> | null = null;
  try {
    const html = await fetchMercadoLivreProductPage(resolved.productUrl, fetcher);
    htmlData = parseMercadoLivreProductHtml(html);
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'falha ao consultar o HTML';
    diagnostics.push(`Consulta HTML: ${reason.slice(0, 160)}.`);
    if (!apiData?.name) throw error;
  }

  // O HTML da página do anúncio representa o preço exibido ao visitante.
  // A API pode devolver o preço-base; quando há divergência, priorizamos a página.
  const priceConflict = apiData?.price != null && htmlData?.price != null &&
    Math.abs(apiData.price - htmlData.price) >= 0.01;
  if (priceConflict) {
    diagnostics.push('Preço divergente entre API e página do anúncio; foi priorizado o valor da página pública.');
  }
  const currentPrice = htmlData?.price ?? apiData?.price ?? null;
  // Se API e página discordam no preço atual, não misturar o preço anterior da API
  // com o preço atual do HTML: isso poderia fabricar um desconto incorreto.
  const candidateOriginalPrice = priceConflict
    ? htmlData?.originalPrice ?? null
    : htmlData?.originalPrice ?? apiData?.originalPrice ?? null;
  const data = {
    name: htmlData?.name ?? apiData?.name ?? '',
    price: currentPrice,
    originalPrice: currentPrice !== null && candidateOriginalPrice !== null &&
      candidateOriginalPrice > currentPrice ? candidateOriginalPrice : null,
    rating: apiData?.rating ?? htmlData?.rating ?? null,
    sales: apiData?.sales ?? htmlData?.sales ?? null,
    niche: apiData?.niche ?? htmlData?.niche ?? 'geral',
    image: apiData?.image ?? htmlData?.image ?? null,
  };
  const discount = data.price !== null && data.originalPrice !== null
    ? Math.round((1 - data.price / data.originalPrice) * 100) : 0;
  const generatedCaption = buildCaption({
    hook: pickHook(data.niche, 0),
    name: data.name,
    price: data.price,
    originalPrice: data.originalPrice,
    discount,
    rating: data.rating,
    sales: data.sales ?? 0,
    link: resolved.affiliateUrl,
  });
  // O aviso de preço ausente vai apenas no diagnóstico privado, nunca na legenda da oferta.
  const caption = data.price === null
    ? generatedCaption.replace('💰 Confira o preço atualizado no link', '')
    : generatedCaption;
  return {
    affiliateUrl: resolved.affiliateUrl,
    productUrl: resolved.productUrl,
    name: data.name,
    price: data.price,
    originalPrice: data.originalPrice,
    caption,
    buttonUrl: resolved.affiliateUrl,
    rating: data.rating,
    sales: data.sales,
    niche: data.niche,
    image: data.image,
    diagnostics,
  };
}
