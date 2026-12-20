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

  // Metadados canônicos têm prioridade sobre links de produtos recomendados.
  const preferred: string[] = [];
  for (const match of source.matchAll(/<(?:link|meta)\\b[^>]*>/gi)) {
    const tag = match[0];
    const rel = tag.match(/\\brel\\s*=\\s*["']([^"']+)["']/i)?.[1]?.toLowerCase() ?? '';
    const property = tag.match(/\\b(?:property|name)\\s*=\\s*["']([^"']+)["']/i)?.[1]?.toLowerCase() ?? '';
    const href = tag.match(/\\bhref\\s*=\\s*["']([^"']+)["']/i)?.[1];
    const content = tag.match(/\\bcontent\\s*=\\s*["']([^"']+)["']/i)?.[1];
    if ((rel.split(/\\s+/).includes('canonical') || property === 'og:url') && (href || content)) {
      preferred.push(href ?? content!);
    }
  }

  const candidates = [
    ...preferred,
    ...(source.match(/https?:\\?\\?\\?\\?\\/\\/[^"'\\s<>]+/gi) ?? []),
    ...(source.match(/(?:href|url|canonical)\\s*[:=]\\s*["']([^"']+)["']/gi) ?? []),
  ];

  for (const candidate of candidates) {
    const raw = candidate.replace(/^(?:href|url|canonical)\\s*[:=]\\s*["']/i, '').replace(/["']$/, '');
    try {
      const url = new URL(raw, landingUrl);
      if (url.protocol !== 'https:' || !isAllowedHost(url.hostname) || !hasSafePort(url) ||
          url.username || url.password || !/\\bMLB-?\\d{6,}\\b/i.test(url.pathname + url.search)) continue;
      return url.toString();
    } catch { /* ignora URLs incompletas e continua procurando */ }
  }

  // Algumas páginas expõem somente o ID no estado JSON, sem URL canônica.
  const id = source.match(/\\bMLB-?(\\d{6,})\\b/i)?.[1];
  return id ? new URL('/p/MLB' + id, 'https://www.mercadolivre.com.br').toString() : null;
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
      headers: { accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8' },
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

    if (/\\bMLB-?\\d{6,}\\b/i.test(current.pathname + current.search)) {
      return { affiliateUrl, productUrl: current.toString() };
    }

    const contentType = response.headers.get('content-type') ?? '';
    if (contentType.includes('text/html') || !contentType || contentType.includes('json')) {
      const body = (await response.text()).slice(0, 2_000_000);
      const extracted = extractProductUrlFromLandingPage(body, current);
      if (extracted) return { affiliateUrl, productUrl: extracted };
    }

    // Mantém o destino para que a etapa seguinte produza um diagnóstico claro
    // caso a página não revele o identificador do anúncio.
    return { affiliateUrl, productUrl: current.toString() };
  }

  throw new Error('Não foi possível resolver o link curto.');
}
