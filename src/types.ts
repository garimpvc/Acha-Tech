export type Marketplace = 'shopee';

export interface Niche {
  id: string;
  nome: string;
  ativo: boolean;
  palavrasChave: string[];
}

export interface Config {
  marca: string;
  corDaMarca: string;
  fusoHorario: string;
  disparo: {
    janelaInicio: string;
    janelaFim: string;
    intervaloMinMinutos: number;
    intervaloMaxMinutos: number;
    produtosPorRodada: number;
    tetoDiarioPorCanal: number;
    naoRepetirProdutoPorDias: number;
    pausarAposFalhasSeguidas: number;
  };
  filtros: {
    notaMinima: number;
    precoMinimo: number;
    precoMinimoInfantil: number;
    precoMaximo: number;
    precoMaximoInfantil: number;
    comissaoMinimaPercentual: number;
    vendasMinimas: number;
  };
  pesosDoIndice: { comissao: number; vendas: number; nota: number; desconto: number };
  catalogo: { atualizarACadaHoras: number; produtosPorBusca: number; maximoPorNicho: number };
  relatorios: { atualizarACadaHoras: number; diasParaTras: number; horaDoResumoDiario: number };
  nichos: Niche[];
}

export interface Product {
  id: string;
  marketplace: Marketplace;
  itemId: string;
  name: string;
  price: number | null;
  priceMax: number | null;
  originalPrice?: number | null; // lido da página oficial da Shopee; null quando não confirmado
  discount: number; // 0..100
  sales: number;
  rating: number | null;
  commissionRate: number; // 0..1
  commissionValue: number | null; // R$ estimado por venda
  image: string | null;
  productLink: string;
  offerLink: string | null;
  shop: string | null;
  niche: string;
  index: number; // 0..100
  seenAt: string;
}

/** Link de afiliado que você mandou para o bot (modo manual). */
export interface QueueItem {
  id: string;
  link: string;
  title: string | null;
  price: number | null;
  originalPrice?: number | null;
  coupon?: string | null;
  couponLink?: string | null;
  image: string | null;
  addedAt: string;
  status: 'pendente' | 'postado' | 'falhou';
  note?: string;
  target?: 'geral' | 'infantil';
}

export interface PostRecord {
  id: string;
  at: string;
  channel: 'telegram';
  marketplace: Marketplace;
  productId: string;
  name: string;
  price: number | null;
  link: string;
  niche: string;
  index: number | null;
  ok: boolean;
  error?: string;
}

export interface DayReport {
  commission: number;
  orders: number;
  appCommission: number;
  appOrders: number;
  pendingCommission: number;
  cancelledOrders: number;
}

export interface HealthItem {
  ok: boolean;
  at: string;
  msg: string;
}

export interface LogEntry {
  at: string;
  level: 'info' | 'aviso' | 'erro';
  msg: string;
}

export interface MercadoLivrePending {
  id: string;
  affiliateUrl: string;
  productUrl: string;
  name: string;
  price: number | null;
  originalPrice: number | null;
  rating: number | null;
  sales: number | null;
  niche: 'infantil' | 'geral';
  image: string | null;
  caption: string;
  createdAt: string;
  publicationStatus: 'pendente' | 'publicando';
}

export interface State {
  version: 1;
  createdAt: string;
  lastRunAt: string | null;
  demo: boolean;
  nicheNames: Record<string, string>;
  telegram: {
    offset: number;
    ownerId: number | null;
    channelId: number | null;
    channelTitle: string | null;
    infantilChannelId: number | null;
    infantilChannelTitle: string | null;
    manualTarget: 'geral' | 'infantil';
    botUsername: string | null;
  };
  paused: { telegram: boolean; reason: string | null };
  consecutiveFailures: number;
  catalog: { updatedAt: string | null; products: Product[]; infantLimit?: number };
  queue: QueueItem[];
  mercadoLivrePending: MercadoLivrePending[];
  mercadoLivrePublishedLinks: string[];
  posts: PostRecord[];
  schedule: { nextPostAt: string | null; day: string | null; countToday: number };
  channelSchedules: Record<'geral' | 'infantil', { nextPostAt: string | null; day: string | null; countToday: number }>;
  reports: { updatedAt: string | null; days: Record<string, DayReport>; lastSummaryDay: string | null };
  health: { shopee: HealthItem | null; telegram: HealthItem | null; reports: HealthItem | null };
  log: LogEntry[];
}

export interface Env {
  shopeeAppId: string | null;
  shopeeSecret: string | null;
  telegramToken: string | null;
  telegramOwnerId: number | null;
  dashboardPassword: string | null;
  anthropicKey: string | null;
  demo: boolean;
}
