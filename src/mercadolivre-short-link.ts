export type MercadoLivreLinkFetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface ResolvedMercadoLivreAffiliateLink {
  /** Link especial original: este é o que deve ser publicado para preservar o rastreamento. */
  affiliateUrl: string;
  /** Destino do redirecionamento, usado somente para identificar/conferir o anúncio. */
  productUrl: string;
}

const ALLOWED_HOSTS = new Set(['meli.la', 'mercadolivre.com.br']);
const isAllowedHost = (hostname: string) => {
  const host = hostname.toLowerCase();
  return ALLOWED_HOSTS.has(host) || host.endsWith('.mercadolivre.com.br');
};
const hasSafePort = (url: URL) => !url.port || url.port === '443';
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/**
 * Resolve links curtos sem seguir redirecionamentos para domínios arbitrários.
 * Não lê HTML, não faz scraping e nunca substitui o link especial original.
 */
export async function resolveMercadoLivreAffiliateShortLink(
  input: string,
  fetcher: MercadoLivreLinkFetch = fetch,
): Promise<ResolvedMercadoLivreAffiliateLink> {
  const affiliateUrl = input.trim();
  let current: URL;

  try {
    current = new URL(affiliateUrl);
  } catch {
    throw new Error('Informe um link válido do Mercado Livre.');
  }

  if (
    current.protocol !== 'https:' ||
    current.hostname.toLowerCase() !== 'meli.la' ||
    !hasSafePort(current) ||
    current.username ||
    current.password
  ) {
    throw new Error('Por segurança, este resolvedor aceita somente links https://meli.la/.');
  }

  // No máximo cinco saltos; cada destino é validado ANTES de ser acessado.
  for (let hop = 0; hop <= 5; hop++) {
    if (current.protocol !== 'https:' || !isAllowedHost(current.hostname) || !hasSafePort(current) || current.username || current.password) {
      throw new Error('O redirecionamento saiu dos domínios oficiais permitidos.');
    }

    const response = await fetcher(current.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(10000),
    });

    if (REDIRECT_STATUSES.has(response.status)) {
      const location = response.headers.get('location');
      if (!location) throw new Error('O redirecionamento não informou o destino.');
      if (hop === 5) throw new Error('O link curto excedeu o limite de redirecionamentos.');

      let next: URL;
      try {
        next = new URL(location, current);
      } catch {
        throw new Error('O link curto informou um destino inválido.');
      }
      if (next.protocol !== 'https:' || !isAllowedHost(next.hostname) || !hasSafePort(next) || next.username || next.password) {
        throw new Error('O link curto tentou redirecionar para um domínio não autorizado.');
      }
      current = next;
      continue;
    }

    if (!response.ok) {
      throw new Error(`Não foi possível abrir o link curto (HTTP ${response.status}).`);
    }
    if (!current.hostname.toLowerCase().endsWith('mercadolivre.com.br')) {
      throw new Error('O link curto não terminou em um endereço oficial de produto do Mercado Livre Brasil.');
    }

    return {
      affiliateUrl,
      productUrl: current.toString(),
    };
  }

  throw new Error('Não foi possível resolver o link curto.');
}
