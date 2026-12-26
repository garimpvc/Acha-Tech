export type MercadoLivreLinkFetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface ResolvedMercadoLivreAffiliateLink {
  /** Link especial original: este é o que deve ser publicado para preservar o rastreamento. */
  affiliateUrl: string;
  /** Destino do anúncio, usado somente para identificar/conferir o produto. */
  productUrl: string;
}

const ALLOWED_HOSTS = new Set(['meli.la', 'mercadolivre.com.br']);
const isAllowedHost = (hostname: string) => {
  const host = hostname.toLowerCase();
  return ALLOWED_HOSTS.has(host) || host.endsWith('.mercadolivre.com.br');
};
const hasSafePort = (url: URL) => !url.port || url.port === '443';
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function extractProductUrlFromLandingPage(html: string, landingUrl: URL): string | null {
  const source = html
    .replace(/\\u002F/gi, '/')
    .replace(/\\\//g, '/')
    .replace(/&amp;/g, '&');

  const preferred: string[] = [];
  for (const match of source.matchAll(/<(?:link|meta)\b[^>]*>/gi)) {
    const tag = match[0];
    const rel = tag.match(/\brel\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase() ?? '';
    const property = tag.match(/\b(?:property|name)\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase() ?? '';
    const href = tag.match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1];
    const content = tag.match(/\bcontent\s*=\s*["']([^"']+)["']/i)?.[1];
    if ((rel.split(/\s+/).includes('canonical') || property === 'og:url') && (href || content)) {
      preferred.push(href ?? content!);
    }
  }

  const candidates = [
    ...preferred,
    ...(source.match(/https?:\/\/[^"'\s<>]+/gi) ?? []),
  ];

  for (const candidate of candidates) {
    try {
      const url = new URL(candidate, landingUrl);
      if (url.protocol !== 'https:' || !isAllowedHost(url.hostname) || !hasSafePort(url) ||
          url.username || url.password || !/\bMLB-?\d{6,}\b/i.test(url.pathname + url.search)) continue;
      return url.toString();
    } catch { /* ignora URLs incompletas e continua procurando */ }
  }

  if (preferred.some((candidate) => /\bMLB-?\d{6,}\b/i.test(candidate))) return null;

  const mlbId = source.match(/\bMLB-?(\d{6,})\b/i)?.[1];
  if (mlbId) return new URL('/p/MLB' + mlbId, 'https://www.mercadolivre.com.br').toString();

  // Algumas páginas de compartilhamento serializam o identificador como número
  // puro em item_id/itemId, sem o prefixo MLB. Só confiar nesses campos nomeados
  // para não confundir preços, contagens ou outros números da página com um anúncio.
  const numericItemId = source.match(/["'](?:item_id|itemId)["']\s*:\s*["']?(\d{6,})["']?/i)?.[1];
  return numericItemId
    ? new URL('/p/MLB' + numericItemId, 'https://www.mercadolivre.com.br').toString()
    : null;
}

/**
 * Resolve o link curto sem sair dos domínios oficiais.
 * Quando o destino é uma página intermediária, procura nela a URL/ID canônico
 * do anúncio. O link especial original é sempre preservado para afiliado.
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
    !isAllowedHost(current.hostname) ||
    !hasSafePort(current) ||
    current.username ||
    current.password
  ) {
    throw new Error('Por segurança, use um link HTTPS oficial do Mercado Livre.');
  }

  // O link completo de afiliado já contém o ID MLB no caminho ou nos parâmetros
  // (por exemplo wid/pdp_filters) e a identificação de afiliado. Não é preciso
  // abrir meli.la nem seguir redirecionamentos; preservamos a URL integral.
  const hasProductId = /\\bMLB-?\\d{6,}\\b/i.test(current.pathname + current.search);
  const hasAffiliateTracking = current.searchParams.has('matt_tool') ||
    current.searchParams.has('matt_word');
  if (current.hostname.toLowerCase() !== 'meli.la' && hasProductId && hasAffiliateTracking) {
    return { affiliateUrl, productUrl: current.toString() };
  }
  if (current.hostname.toLowerCase() !== 'meli.la') {
    throw new Error('O link completo precisa conter o ID do anúncio e os parâmetros de afiliado do Mercado Livre.');
  }

  for (let hop = 0; hop <= 5; hop++) {
    if (current.protocol !== 'https:' || !isAllowedHost(current.hostname) || !hasSafePort(current) || current.username || current.password) {
      throw new Error('O redirecionamento saiu dos domínios oficiais permitidos.');
    }
    if (current.hostname.toLowerCase().endsWith('mercadolivre.com.br') &&
        /\bMLB-?\d{6,}\b/i.test(current.pathname + current.search)) {
      return { affiliateUrl, productUrl: current.toString() };
    }

    const response = await fetcher(current.toString(), {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
        'accept': 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
        'accept-language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
      },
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
      throw new Error('O link curto não terminou em um endereço oficial do Mercado Livre Brasil.');
    }

    // Destinos intermediários (por exemplo /social/...) só são aceitos se
    // o HTML revelar uma URL ou um ID real de anúncio.
    const contentType = response.headers.get('content-type') ?? '';
    if (contentType.includes('text/html') || !contentType || contentType.includes('json')) {
      const body = (await response.text()).slice(0, 2_000_000);
      const extracted = extractProductUrlFromLandingPage(body, current);
      if (extracted) return { affiliateUrl, productUrl: extracted };
    }

    throw new Error('Não foi possível identificar o anúncio no destino do link curto.');
  }

  throw new Error('Não foi possível resolver o link curto.');
}
