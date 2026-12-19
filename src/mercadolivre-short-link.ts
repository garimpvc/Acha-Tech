export type MercadoLivreLinkFetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface ResolvedMercadoLivreAffiliateLink {
  /** Link especial original: este é o que deve ser publicado para preservar o rastreamento. */
  affiliateUrl: string;
  /** Destino do redirecionamento, usado somente para identificar/conferir o anúncio. */
  productUrl: string;
}

/**
 * Resolve somente o redirecionamento de um link curto meli.la.
 * Não lê HTML, não faz scraping e nunca substitui o link especial original.
 */
export async function resolveMercadoLivreAffiliateShortLink(
  input: string,
  fetcher: MercadoLivreLinkFetch = fetch,
): Promise<ResolvedMercadoLivreAffiliateLink> {
  const affiliateUrl = input.trim();
  let shortUrl: URL;

  try {
    shortUrl = new URL(affiliateUrl);
  } catch {
    throw new Error('Informe um link válido do Mercado Livre.');
  }

  if (
    shortUrl.protocol !== 'https:' ||
    shortUrl.hostname.toLowerCase() !== 'meli.la' ||
    shortUrl.username ||
    shortUrl.password
  ) {
    throw new Error('Por segurança, este resolvedor aceita somente links https://meli.la/.');
  }

  const response = await fetcher(shortUrl.toString(), {
    method: 'GET',
    redirect: 'follow',
  });

  if (!response.ok) {
    throw new Error(`Não foi possível abrir o link curto (HTTP ${response.status}).`);
  }

  let productUrl: URL;
  try {
    productUrl = new URL(response.url);
  } catch {
    throw new Error('O link curto não informou um destino válido.');
  }

  const host = productUrl.hostname.toLowerCase();
  if (
    productUrl.protocol !== 'https:' ||
    !(host === 'mercadolivre.com.br' || host.endsWith('.mercadolivre.com.br'))
  ) {
    throw new Error('O link curto não redirecionou para um anúncio oficial do Mercado Livre Brasil.');
  }

  return {
    affiliateUrl,
    productUrl: productUrl.toString(),
  };
}
