import type { FetchLike } from './shopee.ts';

export const MERCADO_LIVRE_API = 'https://api.mercadolibre.com';
export const MERCADO_LIVRE_SITE = 'MLB';

export interface MercadoLivreSearchOptions {
  query: string;
  limit?: number;
  sort?: 'price_asc' | 'price_desc';
}

export interface MercadoLivreCandidate {
  id: string;
  title: string;
  price: number;
  originalPrice: number | null;
  discountPercent: number | null;
  currency: string;
  permalink: string;
  image: string | null;
  sellerId: number | null;
  sellerName: string | null;
  soldQuantity: number | null;
  condition: string | null;
  freeShipping: boolean | null;
}

interface RawSearchItem {
  id?: string;
  title?: string;
  price?: number;
  original_price?: number | null;
  currency_id?: string;
  permalink?: string;
  thumbnail?: string | null;
  seller?: { id?: number; nickname?: string };
  sold_quantity?: number;
  condition?: string;
  shipping?: { free_shipping?: boolean };
}

interface RawSearchResponse {
  results?: RawSearchItem[];
}

const finite = (value: unknown): number | null => {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
};

function trustedProductUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:' || !(host === 'mercadolivre.com.br' || host.endsWith('.mercadolivre.com.br'))) {
      return null;
    }
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * Normaliza somente dados retornados pela API oficial.
 * Comissão e link de afiliado não são inferidos nem fabricados aqui.
 */
export function normalizeMercadoLivreItem(raw: RawSearchItem): MercadoLivreCandidate | null {
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  const price = finite(raw.price);
  const permalink = trustedProductUrl(raw.permalink);

  if (!id || !title || price === null || price <= 0 || !permalink) return null;

  const original = finite(raw.original_price);
  const originalPrice = original !== null && original > price ? original : null;

  return {
    id,
    title,
    price,
    originalPrice,
    discountPercent: originalPrice === null
      ? null
      : Math.round((1 - price / originalPrice) * 100),
    currency: typeof raw.currency_id === 'string' ? raw.currency_id : 'BRL',
    permalink,
    image: typeof raw.thumbnail === 'string' && /^https:\/\//.test(raw.thumbnail)
      ? raw.thumbnail
      : null,
    sellerId: finite(raw.seller?.id),
    sellerName: typeof raw.seller?.nickname === 'string' ? raw.seller.nickname : null,
    soldQuantity: finite(raw.sold_quantity),
    condition: typeof raw.condition === 'string' ? raw.condition : null,
    freeShipping: typeof raw.shipping?.free_shipping === 'boolean' ? raw.shipping.free_shipping : null,
  };
}

export class MercadoLivreClient {
  constructor(
    private accessToken: string,
    private fetcher: FetchLike = fetch,
  ) {
    if (!accessToken.trim()) {
      throw new Error('MERCADOLIVRE_ACCESS_TOKEN não configurado.');
    }
  }

  async searchItems(options: MercadoLivreSearchOptions): Promise<MercadoLivreCandidate[]> {
    const query = options.query.trim();
    if (!query) throw new Error('Informe uma palavra-chave para pesquisar no Mercado Livre.');

    const limit = Math.max(1, Math.min(50, Math.floor(options.limit ?? 20)));
    const url = new URL(`${MERCADO_LIVRE_API}/sites/${MERCADO_LIVRE_SITE}/search`);
    url.searchParams.set('q', query);
    url.searchParams.set('limit', String(limit));
    if (options.sort) url.searchParams.set('sort', options.sort);

    const response = await this.fetcher(url.toString(), {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        Accept: 'application/json',
      },
    });

    if (response.status === 401 || response.status === 403) {
      throw new Error('Mercado Livre recusou o acesso à API. Confira o token e as permissões da aplicação.');
    }
    if (response.status === 429) {
      throw new Error('Limite de consultas do Mercado Livre atingido. Tente novamente mais tarde.');
    }
    if (!response.ok) {
      throw new Error(`Falha na busca do Mercado Livre (HTTP ${response.status}).`);
    }

    const body = await response.json() as RawSearchResponse;
    if (!Array.isArray(body.results)) {
      throw new Error('Resposta inesperada da API do Mercado Livre: lista de resultados ausente.');
    }

    return body.results
      .map(normalizeMercadoLivreItem)
      .filter((item): item is MercadoLivreCandidate => item !== null);
  }
}
