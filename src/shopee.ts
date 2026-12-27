import { createHash } from 'node:crypto';

export const SHOPEE_ENDPOINT = 'https://open-api.affiliate.shopee.com.br/graphql';

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** Assinatura oficial: SHA256(AppId + Timestamp + Payload + Secret), em hexadecimal. */
export function signShopee(appId: string, timestamp: number, payload: string, secret: string): string {
  return createHash('sha256').update(`${appId}${timestamp}${payload}${secret}`).digest('hex');
}

export class ShopeeError extends Error {
  constructor(
    message: string,
    public code: number | null = null,
  ) {
    super(message);
  }
}

const ERROR_HINTS: Record<number, string> = {
  10020: 'assinatura inválida — confira SHOPEE_APP_ID e SHOPEE_SECRET',
  10030: 'limite de requisições atingido — o Acha Tech vai tentar de novo mais tarde',
  10035: 'sua conta ainda não tem acesso à Open API',
  11001: 'parâmetro inválido na consulta',
};

export interface RawOffer {
  itemId?: number | string;
  productName?: string;
  productLink?: string;
  offerLink?: string;
  imageUrl?: string;
  priceMin?: string | number;
  priceMax?: string | number;
  priceDiscountRate?: string | number;
  sales?: string | number;
  ratingStar?: string | number;
  commissionRate?: string | number;
  commission?: string | number;
  shopName?: string;
  shopId?: number | string;
}

/** Seleciona uma oferta somente quando produto e vendedor correspondem exatamente. */
export function findExactShopeeOffer(offers: RawOffer[], itemId: string, shopId: string): RawOffer | undefined {
  const expectedItemId = itemId.trim();
  const expectedShopId = shopId.trim();
  if (!expectedItemId || !expectedShopId) return undefined;
  return offers.find((offer) =>
    String(offer.itemId ?? '').trim() === expectedItemId &&
    String(offer.shopId ?? '').trim() === expectedShopId,
  );
}

const OFFER_FIELDS =
  'itemId productName productLink offerLink imageUrl priceMin priceMax priceDiscountRate sales ratingStar commissionRate commission shopName shopId';

export class ShopeeClient {
  constructor(
    private appId: string,
    private secret: string,
    private fetcher: FetchLike = fetch,
    private now: () => number = () => Date.now(),
    private sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  async gql<T>(query: string, variables?: Record<string, unknown>): Promise<T> {
    let lastErr: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await this.once<T>(query, variables);
      } catch (e) {
        lastErr = e;
        const retriable = !(e instanceof ShopeeError) || e.code === 10030 || e.code === 10000 || e.code === null;
        if (!retriable || attempt === 2) break;
        await this.sleep(1500 * 2 ** attempt);
      }
    }
    throw lastErr;
  }

  private async once<T>(query: string, variables?: Record<string, unknown>): Promise<T> {
    const payload = JSON.stringify(variables ? { query, variables } : { query });
    const ts = Math.floor(this.now() / 1000);
    const signature = signShopee(this.appId, ts, payload, this.secret);
    const res = await this.fetcher(SHOPEE_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `SHA256 Credential=${this.appId}, Timestamp=${ts}, Signature=${signature}`,
      },
      body: payload,
    });
    const text = await res.text();
    let body: { data?: T; errors?: { message?: string; extensions?: { code?: number; message?: string } }[] };
    try {
      body = JSON.parse(text);
    } catch {
      throw new ShopeeError(`Resposta inesperada da Shopee (HTTP ${res.status})`);
    }
    if (body.errors?.length) {
      const err = body.errors[0];
      const code = err.extensions?.code ?? null;
      const hint = code && ERROR_HINTS[code] ? ` (${ERROR_HINTS[code]})` : '';
      throw new ShopeeError(`Shopee: ${err.extensions?.message ?? err.message ?? 'erro'}${hint}`, code);
    }
    if (!res.ok || !body.data) throw new ShopeeError(`Shopee respondeu HTTP ${res.status}`);
    return body.data;
  }

  async productOffers(opts: { keyword?: string; itemId?: string; sortType?: number; listType?: number; limit?: number; page?: number }) {
    const args: string[] = [];
    if (opts.keyword) args.push(`keyword: ${JSON.stringify(opts.keyword)}`);
    if (opts.itemId !== undefined) {
      const itemId = Number(opts.itemId);
      if (!/^\d+$/.test(opts.itemId.trim()) || !Number.isSafeInteger(itemId) || itemId <= 0) {
        throw new ShopeeError('Identificador de produto Shopee inválido');
      }
      args.push(`itemId: ${itemId}`);
    }
    if (opts.sortType) args.push(`sortType: ${opts.sortType}`);
    if (opts.listType !== undefined) args.push(`listType: ${opts.listType}`);
    args.push(`page: ${opts.page ?? 1}`, `limit: ${opts.limit ?? 20}`);
    const q = `{ productOfferV2(${args.join(', ')}) { nodes { ${OFFER_FIELDS} } pageInfo { page limit hasNextPage } } }`;
    const data = await this.gql<{ productOfferV2: { nodes: RawOffer[] } }>(q);
    return data.productOfferV2?.nodes ?? [];
  }

  async shortLink(originUrl: string, subIds: string[]): Promise<string> {
    const ids = subIds.map((s) => s.replace(/[^a-zA-Z0-9]/g, '').slice(0, 30)).filter(Boolean).slice(0, 5);
    const q = `mutation { generateShortLink(input: { originUrl: ${JSON.stringify(originUrl)}, subIds: ${JSON.stringify(ids)} }) { shortLink } }`;
    const data = await this.gql<{ generateShortLink: { shortLink: string } }>(q);
    const link = data.generateShortLink?.shortLink;
    if (!link) throw new ShopeeError('Shopee não devolveu o link curto');
    return link;
  }

  /** Lê todas as conversões no período (paginação por scrollId, que expira em 30 s). */
  async conversions(startSec: number, endSec: number): Promise<RawConversion[]> {
    const out: RawConversion[] = [];
    let scrollId: string | null = null;
    for (let page = 0; page < 40; page++) {
      const scroll = scrollId ? `, scrollId: ${JSON.stringify(scrollId)}` : '';
      const q = `{ conversionReport(purchaseTimeStart: ${startSec}, purchaseTimeEnd: ${endSec}, limit: 500${scroll}) { nodes { purchaseTime conversionId totalCommission utmContent orders { orderId orderStatus items { itemId itemName itemPrice qty itemTotalCommission } } } pageInfo { hasNextPage scrollId } } }`;
      const data: { conversionReport: { nodes: RawConversion[]; pageInfo: { hasNextPage: boolean; scrollId?: string } } } =
        await this.gql(q);
      const r = data.conversionReport;
      out.push(...(r?.nodes ?? []));
      if (!r?.pageInfo?.hasNextPage || !r.pageInfo.scrollId) break;
      scrollId = r.pageInfo.scrollId;
    }
    return out;
  }
}

export interface RawConversion {
  purchaseTime?: number | string;
  conversionId?: number | string;
  totalCommission?: string | number;
  utmContent?: string;
  orders?: { orderId?: string; orderStatus?: string; items?: { itemTotalCommission?: string | number }[] }[];
}
