import type { Config, Niche, Product } from './types.ts';
import type { RawOffer, ShopeeClient } from './shopee.ts';


const normalizeText = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const NON_TARGET_RE = /\b(chave de fenda|chave phillips|chave allen|chave inglesa|parafusadeira|furadeira|broca|soquete|catraca|alicate|serra|serrote|martelo|marreta|torquimetro|esmerilhadeira|lixadeira|solda|soldador|compressor|ferramenta|kit ferramentas|jogo de ferramentas|porca sextavada|parafuso|arruela|bits|bit phillips)\b/i;

export type InfantCategory =
  | 'fraldas' | 'higiene' | 'roupas_bebe' | 'alimentacao_bebe' | 'passeio_bebe'
  | 'brinquedos' | 'roupas_crianca' | 'maternidade' | 'enxoval' | 'quarto_infantil';

const INFANT_PATTERNS: Array<[InfantCategory, RegExp]> = [
  ['fraldas', /\b(fr[a]ldas?|fralda descartavel|fralda de pano)\b/],
  ['higiene', /\b(lencos? umedecidos?|lenco umedecido|toalhas umedecidas|higiene bebe|algodao bebe|pomada assadura|kit higiene bebe)\b/],
  ['roupas_bebe', /\b(body bebe|roupa(s)? bebe|macacao bebe|pijama bebe|meia bebe|saida maternidade|conjunto bebe|vestido bebe)\b/],
  ['alimentacao_bebe', /\b(mamadeira|chupeta|bico mamadeira|prato infantil|talher infantil|cadeira de alimentacao|cadeira alimentacao|babador|copo de transicao|introducao alimentar|kit alimentacao infantil)\b/],
  ['passeio_bebe', /\b(carrinho bebe|carrinho de bebe|organizador de carrinho bebe|berco portatil|berco|cadeirinha (de )?carro|bebe conforto|banheira bebe|trocador)\b/],
  ['brinquedos', /\b(brinquedo(s)? (educativo|infantil|para crianca)|brinquedo para bebe|brinquedo sensorial para bebe|tapete de atividades bebe|organizador de brinquedos|bau de brinquedos|pelucia infantil|boneca infantil|cubo musical|mordedor|chocalho|jogo educativo infantil|jogo de tabuleiro infantil|livro infantil)\b/],
  ['roupas_crianca', /\b(roupa(s)? infantil|roupa(s)? menina(s)?|roupa(s)? menino(s)?|kit menina|kit menino|vestido infantil|fantasia infantil|tenis infantil|sapato infantil|mochila infantil|bicicleta infantil|patinete infantil)\b/],
  ['maternidade', /\b(bolsa maternidade|kit (para )?maternidade|almofada amamentacao|bomba tira leite|sutia amamentacao|cinta pos parto|absorvente para seio|concha amamentacao)\b/],
  ['enxoval', /\b(kit bebe|kit para bebe|kit enxoval|enxoval bebe|jogo de berco|lencol berco|manta bebe|cueiro|fronha infantil)\b/],
  ['quarto_infantil', /\b(decoracao (do )?quarto (de )?bebe|decoracao quarto infantil|quarto bebe|quarto infantil|papel de parede infantil|luminaria infantil|tapete infantil|quadro infantil|adesivo parede infantil|nicho infantil)\b/],
];

/** Classifica o uso real do item; palavras genéricas isoladas não bastam. */
export function classifyInfantProduct(name: string): InfantCategory | null {
  const title = normalizeText(name);
  for (const [category, pattern] of INFANT_PATTERNS) if (pattern.test(title)) return category;
  return null;
}

/** Evita que termos genéricos como "infantil" arrastem produtos sem relação com crianças. */
export function matchesNiche(name: string, niche: Niche): boolean {
  const title = normalizeText(name);
  if (NON_TARGET_RE.test(title)) return false;
  const infantCategory = classifyInfantProduct(name);
  if (niche.id === 'infantil') return infantCategory !== null;
  if (infantCategory !== null) return false;
  const keys = niche.palavrasChave.map(normalizeText).filter((k) => k.length >= 4);
  return keys.some((keyword) => title.includes(keyword));
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};

/** Converte uma oferta crua da API em Product. Nada é inventado: campo ausente vira null/0. */
export function normalizeOffer(o: RawOffer, niche: string, nowIso: string): Product | null {
  const itemId = o.itemId !== undefined && o.itemId !== null ? String(o.itemId) : null;
  const name = (o.productName ?? '').trim();
  const link = o.productLink ?? o.offerLink ?? null;
  if (!itemId || !name || !link) return null;
  const price = num(o.priceMin);
  let rate = num(o.commissionRate) ?? 0;
  if (rate > 1) rate = rate / 100; // aceita "12" ou "0.12"
  let discount = num(o.priceDiscountRate) ?? 0;
  if (discount > 0 && discount <= 1) discount = discount * 100;
  // Não estimamos o preço anterior pelo percentual: a Shopee arredonda o desconto.
  // O preço anterior só será preenchido quando for lido diretamente da página do produto.
  const originalPrice = null;
  const commission = num(o.commission);
  return {
    id: `shopee:${itemId}`,
    marketplace: 'shopee',
    itemId,
    name,
    price,
    priceMax: num(o.priceMax),
    originalPrice,
    discount: Math.max(0, Math.min(100, Math.round(discount))),
    sales: Math.max(0, Math.round(num(o.sales) ?? 0)),
    rating: num(o.ratingStar),
    commissionRate: Math.max(0, rate),
    commissionValue: commission ?? (price !== null ? Math.round(price * rate * 100) / 100 : null),
    image: o.imageUrl ?? null,
    productLink: o.productLink ?? link,
    offerLink: o.offerLink ?? null,
    shop: o.shopName ?? null,
    niche,
    index: 0,
    seenAt: nowIso,
  };
}

/** Índice de 0 a 100: comissão, vendas, nota e desconto, com pesos configuráveis. */
export function scoreProduct(p: Product, weights: Config['pesosDoIndice']): number {
  const c = Math.min(p.commissionRate / 0.15, 1); // 15%+ = nota máxima
  const s = Math.min(Math.log10(p.sales + 1) / 4, 1); // 10 mil vendas = nota máxima
  const r = p.rating === null ? 0 : Math.max(0, Math.min((p.rating - 4) / 1, 1));
  const d = Math.min(p.discount / 60, 1); // 60%+ = nota máxima
  const total = weights.comissao + weights.vendas + weights.nota + weights.desconto;
  if (total <= 0) return 0;
  const v = (weights.comissao * c + weights.vendas * s + weights.nota * r + weights.desconto * d) / total;
  return Math.round(v * 100);
}

export function passesFilters(p: Product, f: Config['filtros']): boolean {
  if (p.price === null) return false;
  if (p.price < f.precoMinimo || p.price > f.precoMaximo) return false;
  if (p.rating !== null && p.rating < f.notaMinima) return false;
  if (p.rating === null) return false;
  if (p.commissionRate * 100 < f.comissaoMinimaPercentual) return false;
  if (p.sales < f.vendasMinimas) return false;
  return true;
}

export interface RefreshResult {
  products: Product[];
  queries: number;
  errors: string[];
  found: number;
}

/** Busca produtos por nicho (mais vendidos + maior comissão), filtra, pontua e mantém os melhores. */
export async function refreshCatalog(
  client: ShopeeClient,
  config: Config,
  now: Date,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<RefreshResult> {
  const nowIso = now.toISOString();
  const startedAt = Date.now();
  const maxDurationMs = 75_000;
  const byId = new Map<string, Product>();
  const errors: string[] = [];
  let queries = 0;
  let found = 0;
  const allowed = new Set(['organizacao', 'cozinha', 'decoracao', 'infantil']);
  const niches = config.nichos.filter((n: Niche) => n.ativo && allowed.has(n.id));
  catalog: for (const niche of niches) {
    for (const keyword of niche.palavrasChave) {
      for (const sortType of [2, 5]) {
        if (Date.now() - startedAt >= maxDurationMs) {
          errors.push('Atualização parcial: limite de 75 segundos atingido; continuará na próxima rodada.');
          break catalog;
        }
        queries++;
        try {
          const offers = await client.productOffers({ keyword, sortType, limit: config.catalogo.produtosPorBusca });
          found += offers.length;
          for (const o of offers) {
            const p = normalizeOffer(o, niche.id, nowIso);
            const filters = niche.id === 'infantil' ? { ...config.filtros, precoMinimo: config.filtros.precoMinimoInfantil, precoMaximo: config.filtros.precoMaximoInfantil } : config.filtros;
            if (!p || !matchesNiche(p.name, niche) || !passesFilters(p, filters)) continue;
            p.index = scoreProduct(p, config.pesosDoIndice);
            const prev = byId.get(p.id);
            if (!prev || prev.index < p.index) byId.set(p.id, p);
          }
        } catch (e) {
          errors.push(`"${keyword}": ${(e as Error).message}`);
        }
        await sleep(350);
      }
    }
  }
  const products: Product[] = [];
  for (const niche of niches) {
    const list = [...byId.values()]
      .filter((p) => p.niche === niche.id)
      .sort((a, b) => b.index - a.index)
      .slice(0, config.catalogo.maximoPorNicho);
    products.push(...list);
  }
  products.sort((a, b) => b.index - a.index);
  return { products, queries, errors, found };
}
