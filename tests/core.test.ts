import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { signShopee, ShopeeClient } from '../src/shopee.ts';
import { normalizeOffer, passesFilters, scoreProduct, matchesNiche, classifyInfantProduct, reclassifyCachedCatalog } from '../src/catalog.ts';
import { inWindow, localDay } from '../src/time.ts';
import { open, seal } from '../src/crypto.ts';
import { buildCaption, pickHook } from '../src/copy.ts';
import { parseLinks, isShopeeUrl, nameFromShopeeUrl, parsePrice, originalPriceFromShopeeHtml } from '../src/shopeelink.ts';
import { aggregate, APP_TAG } from '../src/reports.ts';
import { shouldPost, pickCandidates, registerPost } from '../src/scheduler.ts';
import { emptyState } from '../src/store.ts';
import { sameProductIdentity } from '../src/product-identity.ts';
import { loadConfig, validateConfig, loadEnv } from '../src/config.ts';
import type { Config, Product } from '../src/types.ts';

const config: Config = loadConfig();

const product = (over: Partial<Product> = {}): Product => ({
  id: 'shopee:1',
  marketplace: 'shopee',
  itemId: '1',
  name: 'Fone Bluetooth TWS',
  price: 99.9,
  priceMax: 109.9,
  discount: 30,
  sales: 5000,
  rating: 4.8,
  commissionRate: 0.1,
  commissionValue: 9.99,
  image: 'https://x/img.png',
  productLink: 'https://shopee.com.br/p/1',
  offerLink: 'https://s.shopee.com.br/o1',
  shop: 'Loja',
  niche: 'audio',
  index: 70,
  seenAt: new Date().toISOString(),
  ...over,
});

describe('Shopee', () => {
  it('assina como a documentação: sha256(AppId + Timestamp + Payload + Secret)', () => {
    const payload = '{"query":"{ x }"}';
    const expected = createHash('sha256').update(`123${1700000000}${payload}segredo`).digest('hex');
    expect(signShopee('123', 1700000000, payload, 'segredo')).toBe(expected);
    expect(expected).toMatch(/^[a-f0-9]{64}$/);
  });

  it('envia o cabeçalho Authorization com a assinatura do corpo exato', async () => {
    let seen: { headers: Record<string, string>; body: string } | null = null;
    const client = new ShopeeClient('111', 'abc', async (_u, init) => {
      seen = { headers: init!.headers as Record<string, string>, body: String(init!.body) };
      return new Response(JSON.stringify({ data: { productOfferV2: { nodes: [] } } }));
    }, () => 1_700_000_000_000);
    await client.productOffers({ keyword: 'fone', sortType: 2, limit: 10 });
    const auth = seen!.headers.Authorization;
    expect(auth).toBe(`SHA256 Credential=111, Timestamp=1700000000, Signature=${signShopee('111', 1700000000, seen!.body, 'abc')}`);
    expect(seen!.body).toContain('keyword: \\"fone\\"');
  });

  it('não repete em erro de assinatura e explica o problema', async () => {
    let calls = 0;
    const client = new ShopeeClient('1', '2', async () => {
      calls++;
      return new Response(JSON.stringify({ errors: [{ message: 'Invalid Signature', extensions: { code: 10020, message: 'Invalid Signature' } }] }));
    }, Date.now, async () => {});
    await expect(client.productOffers({ keyword: 'x' })).rejects.toThrow(/SHOPEE_APP_ID/);
    expect(calls).toBe(1);
  });

  it('tenta de novo em limite de requisições', async () => {
    let calls = 0;
    const client = new ShopeeClient('1', '2', async () => {
      calls++;
      if (calls < 3) return new Response(JSON.stringify({ errors: [{ message: 'rate', extensions: { code: 10030 } }] }));
      return new Response(JSON.stringify({ data: { productOfferV2: { nodes: [{ itemId: 5 }] } } }));
    }, Date.now, async () => {});
    const nodes = await client.productOffers({ keyword: 'x' });
    expect(calls).toBe(3);
    expect(nodes).toHaveLength(1);
  });

  it('limpa subIds para o formato aceito', async () => {
    let body = '';
    const client = new ShopeeClient('1', '2', async (_u, init) => {
      body = String(init!.body);
      return new Response(JSON.stringify({ data: { generateShortLink: { shortLink: 'https://s.shopee.com.br/abc' } } }));
    });
    const link = await client.shortLink('https://shopee.com.br/p/1', ['acha-tech', 'tg', 'casa inteligente', 'p1', 'x', 'extra']);
    expect(link).toBe('https://s.shopee.com.br/abc');
    expect(body).toContain('[\\"achatech\\",\\"tg\\",\\"casainteligente\\",\\"p1\\",\\"x\\"]');
  });
});

describe('Catálogo e índice', () => {
  it('aceita apenas produtos compatíveis com o nicho e bloqueia ferramentas', () => {
    const org = config.nichos.find(n => n.id === 'organizacao')!;
    const dec = config.nichos.find(n => n.id === 'decoracao')!;
    expect(matchesNiche('Caixa Organizadora Multiuso', org)).toBe(true);
    expect(matchesNiche('Chave de fenda kit profissional', dec)).toBe(false);
    expect(matchesNiche('Ferramenta para casa', dec)).toBe(false);
    expect(matchesNiche('Luminária de mesa decorativa', dec)).toBe(true);
    const infantil = config.nichos.find(n => n.id === 'infantil')!;
    expect(classifyInfantProduct('Lenço umedecido pacote econômico')).toBe('higiene');
    expect(classifyInfantProduct('Fralda descartável tamanho G')).toBe('fraldas');
    expect(classifyInfantProduct('Bolsa maternidade grande')).toBe('maternidade');
    expect(classifyInfantProduct('Organizador de brinquedos infantil')).toBe('brinquedos');
    expect(classifyInfantProduct('Capa de celular infantil')).toBeNull();
    expect(matchesNiche('Lenço umedecido pacote econômico', infantil)).toBe(true);
    expect(matchesNiche('Capa de celular infantil', infantil)).toBe(false);
    expect(matchesNiche('Organizador de brinquedos infantil', org)).toBe(false);
    const expandedExamples: Array<[string, string]> = [
      ['Kit Blocos de Montar Infantil', 'brinquedos'],
      ['Brinquedo para Presente', 'brinquedos'],
      ['Lego 500 Peças', 'brinquedos'],
      ['Boneca com Acessórios', 'brinquedos'],
      ['Pista de Carrinho para Crianças', 'brinquedos'],
      ['Brinquedo Montessori de Madeira', 'brinquedos'],
      ['Conjunto de Body para Bebê', 'roupas_bebe'],
      ['Pijama Infantil Menina', 'roupas_crianca'],
      ['Tênis Infantil', 'roupas_crianca'],
      ['Pomada para Assadura de Bebê', 'higiene'],
      ['Shampoo Infantil Hipoalergênico', 'higiene'],
      ['Toalha de Banho com Capuz para Bebê', 'higiene'],
      ['Kit Mamadeira e Bicos', 'alimentacao_bebe'],
      ['Cadeira de Alimentação para Bebê', 'alimentacao_bebe'],
      ['Extrator de Leite Materno Elétrico', 'maternidade'],
      ['Coletor de Leite Materno', 'maternidade'],
      ['Sutiã de Amamentação', 'maternidade'],
      ['Camisola para Amamentação', 'maternidade'],
      ['Blusa de Amamentação', 'maternidade'],
      ['Roupa para Gestante', 'maternidade'],
      ['Bolsa Maternidade', 'maternidade'],
      ['Berço Portátil', 'passeio_bebe'],
      ['Carrinho de Bebê', 'passeio_bebe'],
      ['Cama Infantil Montessoriana', 'quarto_infantil'],
      ['Jogo de Cama Infantil', 'enxoval'],
      ['Colchão para Berço', 'enxoval'],
      ['Fralda Ecológica Reutilizável', 'fraldas'],
    ];
    for (const [name, category] of expandedExamples) {
      expect(classifyInfantProduct(name), name).toBe(category);
      expect(matchesNiche(name, infantil), name).toBe(true);
      expect(matchesNiche(name, org), name).toBe(false);
    }
    expect(classifyInfantProduct('Capa de celular para criança')).toBeNull();
    expect(classifyInfantProduct('Organizador de gaveta multiuso')).toBeNull();
  });

  it('normaliza ofertas sem inventar campos', () => {
    const p = normalizeOffer({ itemId: 9, productName: 'Produto', productLink: 'https://s/p', priceMin: '49.90', commissionRate: '0.12', priceDiscountRate: 25, sales: '1200', ratingStar: '4.7' }, 'casa', 'now')!;
    expect(p.price).toBe(49.9);
    expect(p.originalPrice).toBeNull();
    expect(p.commissionRate).toBeCloseTo(0.12);
    expect(p.commissionValue).toBeCloseTo(5.99);
    expect(p.image).toBeNull();
    expect(normalizeOffer({ productName: 'sem id' }, 'casa', 'now')).toBeNull();
  });

  it('não estima preço anterior usando percentual arredondado da oferta', () => {
    const p = normalizeOffer({ itemId: 9, productName: 'Produto', productLink: 'https://s/p', priceMin: '29.90', priceDiscountRate: 70 }, 'casa', 'now')!;
    expect(p.originalPrice).toBeNull();
  });

  it('não estima preço anterior quando não há desconto informado', () => {
    const p = normalizeOffer({ itemId: 2, productName: 'x', productLink: 'https://s', priceMin: 50 }, 'c', 'n')!;
    expect(p.originalPrice).toBeNull();
  });

  it('aceita comissão em percentual inteiro', () => {
    const p = normalizeOffer({ itemId: 1, productName: 'x', productLink: 'https://s', commissionRate: '12' }, 'c', 'n')!;
    expect(p.commissionRate).toBeCloseTo(0.12);
  });

  it('índice cresce com comissão, vendas, nota e desconto e fica entre 0 e 100', () => {
    const w = config.pesosDoIndice;
    const low = scoreProduct(product({ commissionRate: 0.02, sales: 10, rating: 4.1, discount: 0 }), w);
    const high = scoreProduct(product({ commissionRate: 0.2, sales: 50000, rating: 5, discount: 70 }), w);
    expect(high).toBe(100);
    expect(low).toBeGreaterThanOrEqual(0);
    expect(high).toBeGreaterThan(low);
  });

  it('filtra por nota, preço, comissão e vendas', () => {
    const f = config.filtros;
    expect(passesFilters(product(), f)).toBe(true);
    expect(passesFilters(product({ rating: 4.2 }), f)).toBe(false);
    expect(passesFilters(product({ price: 10 }), f)).toBe(false);
    expect(passesFilters(product({ commissionRate: 0.01 }), f)).toBe(false);
    expect(passesFilters(product({ sales: 3 }), f)).toBe(false);
    expect(passesFilters(product({ price: null }), f)).toBe(false);
  });
});

describe('Horário', () => {
  it('usa o horário de Brasília', () => {
    expect(localDay(new Date('2026-11-09T02:30:00Z'), 'America/Sao_Paulo')).toBe('2026-11-08');
    expect(inWindow(new Date('2026-11-08T12:00:00Z'), 'America/Sao_Paulo', '09:00', '22:00')).toBe(true); // 09:00 local
    expect(inWindow(new Date('2026-11-08T11:59:00Z'), 'America/Sao_Paulo', '09:00', '22:00')).toBe(false); // 08:59
    expect(inWindow(new Date('2026-11-09T01:00:00Z'), 'America/Sao_Paulo', '09:00', '22:00')).toBe(false); // 22:00
    expect(inWindow(new Date('2026-11-09T02:00:00Z'), 'America/Sao_Paulo', '22:00', '02:00')).toBe(true); // 23:00
  });
});

describe('Criptografia', () => {
  it('ida e volta com a senha certa, falha com a errada', async () => {
    const data = { a: 1, nome: 'Ação ✓' };
    const s = await seal(data, 'senha');
    expect(JSON.stringify(s)).not.toContain('Ação');
    expect(await open(s, 'senha')).toEqual(data);
    await expect(open(s, 'errada')).rejects.toThrow(/Senha/);
  });
});

describe('Chamada padronizada', () => {
  it('usa exatamente a mesma frase neutra para qualquer nicho e produto', () => {
    const expected = '🛍️ Olha só este achadinho!';
    expect(pickHook('infantil', 0, 'Bolsa maternidade')).toBe(expected);
    expect(pickHook('cozinha', 5, 'Panela')).toBe(expected);
    expect(pickHook('organizacao', 12, 'Caixa organizadora')).toBe(expected);
    expect(pickHook('decoracao', 99, 'Luminária')).toBe(expected);
    expect(pickHook('manual', 2, 'Produto qualquer')).toBe(expected);
  });
});

describe('Legenda', () => {
  it('usa o desconto informado pela API sem inventar preço anterior', () => {
    const c = buildCaption({ hook: 'Achado', name: 'Fone <b>TWS</b> & case', price: 89.9, discount: 30, rating: 4.8, sales: 2300, link: 'https://s.shopee.com.br/x' });
    expect(c).toContain('Fone &lt;b&gt;TWS&lt;/b&gt; &amp; case');
    expect(c).toContain('R$ 89,90');
    expect(c).toContain('30% de desconto');
    expect(c).not.toContain('Era:');
    expect(c).not.toContain('De R' + '$');
    expect(c).toContain('⭐ 4,8');
    expect(c).toContain('#publi');
    expect(c.length).toBeLessThanOrEqual(1024);
  });
  it('mostra preço anterior confirmado em texto normal, sem tachado', () => {
    const c = buildCaption({ hook: 'Achado', name: 'Produto', price: 69.9, originalPrice: 99.9, discount: 30, link: 'https://s.shopee.com.br/x' });
    expect(c).toContain('De R$ 99,90 por R$ 69,90');
    expect(c).not.toContain('<s>');
    expect(c).toContain('30% de desconto');
  });
  it('sem preço conhecido, não inventa valor', () => {
    const c = buildCaption({ hook: 'x', name: 'y', price: null, link: 'https://s.shopee.com.br/1' });
    expect(c).toContain('Confira o preço atualizado no link');
    expect(c).not.toMatch(/R\\$/);
  });
});

describe('Links manuais da Shopee', () => {
  it('reconhece links da Shopee e recusa imitações', () => {
    expect(isShopeeUrl('https://s.shopee.com.br/abc')).toBe(true);
    expect(isShopeeUrl('https://shopee.com.br/Fone-i.1.2')).toBe(true);
    expect(isShopeeUrl('https://shope.ee/abc')).toBe(true);
    expect(isShopeeUrl('https://shopee.com.br.golpe.com/x')).toBe(false);
    expect(isShopeeUrl('http://s.shopee.com.br/abc')).toBe(false);
    expect(isShopeeUrl('https://mercadolivre.com/sec/1')).toBe(false);
  });
  it('lê vários links, com nome e preço opcionais', () => {
    const r = parseLinks('/add https://s.shopee.com.br/a | Ventilador | 1.299,90\nhttps://s.shopee.com.br/b\nhttps://golpe.com/x\ntexto solto');
    expect(r.items).toEqual([
      { link: 'https://s.shopee.com.br/a', title: 'Ventilador', price: 1299.9, originalPrice: null, coupon: null, couponLink: null },
      { link: 'https://s.shopee.com.br/b', title: null, price: null, originalPrice: null, coupon: null, couponLink: null },
    ]);
    expect(r.invalid).toEqual(['https://golpe.com/x']);
  });
  it('tira o nome do produto do endereço da Shopee', () => {
    expect(nameFromShopeeUrl('https://shopee.com.br/Fone-Bluetooth-TWS-com-Case-i.123.456?x=1')).toBe('Fone Bluetooth TWS com Case');
    expect(nameFromShopeeUrl('https://shopee.com.br/')).toBeNull();
  });
  it('extrai o preço anterior real em JSON normal, escapado e com entidades HTML', () => {
    expect(originalPriceFromShopeeHtml('{"price_before_discount":10000000}', 29.90, 70)).toBe(100);
    expect(originalPriceFromShopeeHtml('{\"priceBeforeDiscount\":\"10000000\"}', 29.90, 70)).toBe(100);
    expect(originalPriceFromShopeeHtml('<script>var p = &quot;original_price&quot;: 10000000;</script>', 29.90, 70)).toBe(100);
    expect(originalPriceFromShopeeHtml('{"price_before_discount":10000000}', 29.90, 60)).toBeNull();
    expect(originalPriceFromShopeeHtml('<html>sem preço anterior</html>', 29.90, 70)).toBeNull();
  });
  it('entende preço em formato brasileiro', () => {
    expect(parsePrice('R$ 89,90')).toBe(89.9);
    expect(parsePrice('1.299,90')).toBe(1299.9);
    expect(parsePrice('abc')).toBeNull();
  });
});

describe('Relatórios', () => {
  it('soma por dia, separa o que veio do app e ignora cancelados', () => {
    const t = Date.UTC(2026, 10, 8, 15) / 1000; // 12:00 em Brasília
    const days = aggregate(
      [
        { purchaseTime: t, utmContent: `${APP_TAG}-tg-casa`, orders: [{ orderStatus: 'COMPLETED', items: [{ itemTotalCommission: '5.50' }] }] },
        { purchaseTime: t, utmContent: 'outro', orders: [{ orderStatus: 'PENDING', items: [{ itemTotalCommission: '2' }] }] },
        { purchaseTime: t, utmContent: APP_TAG, orders: [{ orderStatus: 'CANCELLED', items: [{ itemTotalCommission: '9' }] }] },
      ],
      'America/Sao_Paulo',
    );
    expect(days['2026-11-08']).toEqual({ commission: 7.5, orders: 2, appCommission: 5.5, appOrders: 1, pendingCommission: 2, cancelledOrders: 1 });
  });
});

describe('Identidade semântica de produtos', () => {
  it('reconhece a mesma colmeia e o mesmo escorredor com títulos e IDs de vendedores diferentes', () => {
    expect(sameProductIdentity(
      { id: 'shopee:1', name: 'Colmeia Organizadora para Gaveta de Roupas 10 Nichos' },
      { id: 'shopee:99', name: 'Organizador Colmeia Gaveta 10 Nichos Dobrável' },
    )).toBe(true);
    expect(sameProductIdentity(
      { id: 'shopee:2', name: 'Escorredor de Pratos Inox 2 Andares' },
      { id: 'shopee:88', name: 'Escorredor de Louça Aço Inox 2 Andares' },
    )).toBe(true);
  });

  it('não bloqueia produtos diferentes só por pertencerem à mesma categoria', () => {
    expect(sameProductIdentity(
      { id: 'shopee:3', name: 'Organizador de Gaveta com Divisórias' },
      { id: 'shopee:4', name: 'Colmeia Organizadora para Roupas' },
    )).toBe(false);
    expect(sameProductIdentity(
      { id: 'shopee:5', name: 'Escorredor de Pratos Inox 2 Andares' },
      { id: 'shopee:6', name: 'Escorredor de Pratos Inox 1 Andar' },
    )).toBe(false);
  });
});

  it('reconhece equivalentes de outras categorias sem depender de uma lista fixa', () => {
    expect(sameProductIdentity(
      { id: 'shopee:101', name: 'Suporte articulado para celular de mesa ajustável' },
      { id: 'shopee:202', name: 'Suporte de mesa ajustável articulado para telefone' },
    )).toBe(true);
    expect(sameProductIdentity(
      { id: 'shopee:303', name: 'Tapete antiderrapante para cozinha 40x60' },
      { id: 'shopee:404', name: 'Tapete de cozinha antiderrapante 40x60' },
    )).toBe(true);
    expect(sameProductIdentity(
      { id: 'shopee:505', name: 'Garrafa térmica inox 1 litro' },
      { id: 'shopee:606', name: 'Garrafa térmica inox 2 litros' },
    )).toBe(false);
  });

describe('Agendador', () => {
  const at = (iso: string) => new Date(iso);
  const ready = () => {
    const s = emptyState(new Date());
    s.telegram.channelId = -100;
    return s;
  };

  it('respeita pausa, canal, janela, intervalo e teto', () => {
    const noon = at('2026-11-08T15:00:00Z'); // 12:00 Brasília
    expect(shouldPost(ready(), config, noon)).toEqual({ post: true, slots: 1 });
    const paused = ready();
    paused.paused = { telegram: true, reason: 'teste' };
    expect(shouldPost(paused, config, noon).post).toBe(false);
    const noChannel = emptyState(new Date());
    expect(shouldPost(noChannel, config, noon)).toMatchObject({ post: false, reason: expect.stringContaining('canal') });
    expect(shouldPost(ready(), config, at('2026-11-08T07:00:00Z'))).toMatchObject({ post: false, reason: expect.stringContaining('janela') });
    const waiting = ready();
    waiting.channelSchedules.geral.nextPostAt = at('2026-11-08T15:30:00Z').toISOString();
    expect(shouldPost(waiting, config, noon).post).toBe(false);
    const full = ready();
    full.channelSchedules.geral = { day: '2026-11-08', countToday: config.disparo.tetoDiarioPorCanal, nextPostAt: null };
    expect(shouldPost(full, config, noon)).toMatchObject({ post: false, reason: expect.stringContaining('teto') });
  });

  it('zera a contagem no dia seguinte e sorteia o intervalo dentro dos limites', () => {
    const s = ready();
    s.channelSchedules.geral = { day: '2026-11-07', countToday: 20, nextPostAt: null };
    registerPost(s, config, at('2026-11-08T15:00:00Z'), () => 0.5);
    expect(s.channelSchedules.geral.countToday).toBe(1);
    const mins = (new Date(s.channelSchedules.geral.nextPostAt!).getTime() - at('2026-11-08T15:00:00Z').getTime()) / 60000;
    expect(mins).toBeGreaterThanOrEqual(config.disparo.intervaloMinMinutos);
    expect(mins).toBeLessThanOrEqual(config.disparo.intervaloMaxMinutos);
  });


  it('bloqueia duplicata semântica do catálogo mesmo com ID de outro vendedor', () => {
    const s = ready();
    const now = at('2026-11-08T15:00:00Z');
    s.posts = [{
      id: 'old', at: at('2026-11-08T14:00:00Z').toISOString(), channel: 'telegram',
      marketplace: 'shopee', productId: 'shopee:old', name: 'Colmeia Organizadora para Gaveta 10 Nichos',
      price: 20, link: '', niche: 'organizacao', index: 80, ok: true,
    }];
    s.catalog.products = [
      product({ id: 'shopee:new', name: 'Organizador Colmeia Gaveta 10 Nichos Dobrável', niche: 'organizacao' }),
      product({ id: 'shopee:other', name: 'Organizador de Gaveta com Divisórias', niche: 'organizacao', index: 70 }),
    ];
    expect(pickCandidates(s, config, now, 2).map((x) => x.kind === 'shopee' ? x.product.id : x.item.id)).toEqual(['shopee:other']);
  });

  it('aplica a deduplicação também à fila manual', () => {
    const s = ready();
    const now = at('2026-11-08T15:00:00Z');
    s.posts = [{
      id: 'old', at: at('2026-11-08T14:00:00Z').toISOString(), channel: 'telegram',
      marketplace: 'shopee', productId: 'shopee:old', name: 'Escorredor de Pratos Inox 2 Andares',
      price: 80, link: '', niche: 'cozinha', index: 80, ok: true,
    }];
    s.queue = [{
      id: 'manual', link: 'https://s.shopee.com.br/outro-vendedor',
      title: 'Escorredor de Louça Aço Inox 2 Andares', price: 80, image: null,
      addedAt: now.toISOString(), status: 'pendente', target: 'geral',
    }];
    expect(pickCandidates(s, config, now, 1, 'geral')).toHaveLength(0);
  });

  it('mantém agendas e catálogo separados entre Geral e Infantil', () => {
    const s = ready();
    s.telegram.infantilChannelId = -200;
    const now = at('2026-11-08T15:00:00Z');
    s.catalog.products = [
      product({ id: 'org', niche: 'organizacao' }),
      product({ id: 'inf', niche: 'infantil', name: 'Fralda descartável tamanho G' }),
    ];
    expect(shouldPost(s, config, now, 'geral').post).toBe(true);
    expect(shouldPost(s, config, now, 'infantil').post).toBe(true);
    expect(pickCandidates(s, config, now, 2, 'geral').map(x => x.kind === 'shopee' ? x.product.id : x.item.id)).toEqual(['org']);
    expect(pickCandidates(s, config, now, 2, 'infantil').map(x => x.kind === 'shopee' ? x.product.id : x.item.id)).toEqual(['inf']);
    registerPost(s, config, now, () => 0.5, 'infantil');
    expect(s.channelSchedules.infantil.countToday).toBe(1);
    expect(s.channelSchedules.geral.countToday).toBe(0);
  });

  it('prioriza seus links, alterna nichos e não repete produto recente', () => {
    const s = ready();
    const now = at('2026-11-08T15:00:00Z');
    s.catalog.products = [
      product({ id: 'shopee:a', niche: config.nichos[0].id, index: 90 }),
      product({ id: 'shopee:b', name: 'Caixa organizadora multiuso com tampa', niche: config.nichos[0].id, index: 85 }),
      product({ id: 'shopee:c', niche: config.nichos[1].id, index: 60 }),
    ];
    s.posts = [{ id: 'x', at: at('2026-11-08T14:00:00Z').toISOString(), channel: 'telegram', marketplace: 'shopee', productId: 'shopee:a', name: 'a', price: 1, link: '', niche: config.nichos[0].id, index: 90, ok: true }];
    s.queue = [{ id: 'm1', link: 'https://s.shopee.com.br/1', title: null, price: null, image: null, addedAt: now.toISOString(), status: 'pendente' }];
    const picks = pickCandidates(s, config, now, 3);
    expect(picks[0]?.kind).toBe('manual'); // links enviados pela dona do canal têm prioridade
    const ids = picks.filter((p) => p.kind === 'shopee').map((p) => (p as { product: Product }).product.id);
    expect(ids).not.toContain('shopee:a'); // postado há 1 h
    expect(ids[0]).toBe('shopee:c'); // segundo nicho ativo está há mais tempo sem post
    expect(ids).toContain('shopee:b');
  });
});

describe('Configuração', () => {
  it('o arquivo padrão é válido', () => {
    expect(() => validateConfig(config)).not.toThrow();
  });
  it('recusa configuração errada com mensagem clara', () => {
    const bad = structuredClone(config);
    bad.disparo.janelaInicio = '9h';
    bad.filtros.precoMaximo = 1;
    expect(() => validateConfig(bad)).toThrow(/janelaInicio[\s\S]*precoMaximo/);
  });
  it('lê segredos do ambiente', () => {
    const env = loadEnv({ SHOPEE_APP_ID: ' 1 ', SHOPEE_SECRET: '', TELEGRAM_OWNER_ID: '123', DASHBOARD_PASSWORD: 'x' } as NodeJS.ProcessEnv);
    expect(env.shopeeAppId).toBe('1');
    expect(env.shopeeSecret).toBeNull();
    expect(env.telegramOwnerId).toBe(123);
  });
});


describe('Regressões da deduplicação', () => {
  it('não confunde variantes quando um número coincide e outro muda', () => {
    expect(sameProductIdentity(
      { id: 'shopee:a', name: 'Escorredor inox 2 andares 10 pratos' },
      { id: 'shopee:b', name: 'Escorredor inox 3 andares 10 pratos' },
    )).toBe(false);
  });

  it('não bloqueia link manual de um canal por postagem do outro canal', () => {
    const s = emptyState(new Date());
    const now = new Date('2026-11-08T15:00:00Z');
    s.telegram.channelId = -100;
    s.telegram.infantilChannelId = -200;
    s.posts = [{
      id: 'old', at: new Date('2026-11-08T14:00:00Z').toISOString(), channel: 'telegram',
      marketplace: 'shopee', productId: 'manual:mesmo-link', name: 'Produto sem título',
      price: null, link: 'https://s.shopee.com.br/mesmo', niche: 'organizacao', index: null, ok: true,
    }];
    s.queue = [{
      id: 'infantil', link: 'https://s.shopee.com.br/mesmo', title: null, price: null,
      image: null, addedAt: now.toISOString(), status: 'pendente', target: 'infantil',
    }];
    expect(pickCandidates(s, config, now, 1, 'infantil')).toHaveLength(1);
  });

  it('não seleciona duas vezes o mesmo link sem título na fila do mesmo canal', () => {
    const s = emptyState(new Date());
    const now = new Date('2026-11-08T15:00:00Z');
    s.telegram.channelId = -100;
    s.queue = [1, 2].map((n) => ({
      id: String(n), link: 'https://s.shopee.com.br/igual', title: null, price: null,
      image: null, addedAt: now.toISOString(), status: 'pendente' as const, target: 'geral' as const,
    }));
    expect(pickCandidates(s, config, now, 2, 'geral')).toHaveLength(1);
  });
});


describe('Diversidade de produtos e famílias saturadas', () => {
  it('não publica outro escorredor quando um escorredor saiu nos últimos cinco dias', () => {
    const s = emptyState(new Date());
    s.telegram.channelId = -100;
    const now = new Date('2026-11-08T15:00:00Z');
    s.posts = [{
      id: 'old', at: new Date('2026-11-07T14:00:00Z').toISOString(), channel: 'telegram',
      marketplace: 'shopee', productId: 'shopee:old', name: 'Escorredor de Pratos Inox 2 Andares',
      price: 80, link: '', niche: 'cozinha', index: 80, ok: true,
    }];
    s.catalog.products = [
      product({ id: 'shopee:new1', name: 'Escorredor de Louça Retrátil para Pia', niche: 'cozinha', index: 99 }),
      product({ id: 'shopee:new2', name: 'Escorredor de Pratos Dobrável', niche: 'cozinha', index: 98 }),
      product({ id: 'shopee:other', name: 'Porta Temperos Giratório', niche: 'cozinha', index: 70 }),
    ];
    expect(pickCandidates(s, config, now, 1, 'geral').map((x) => x.kind === 'shopee' ? x.product.id : x.item.id))
      .toEqual(['shopee:other']);
  });

  it('não publica outra colmeia quando uma colmeia saiu nos últimos cinco dias', () => {
    const s = emptyState(new Date());
    s.telegram.channelId = -100;
    const now = new Date('2026-11-08T15:00:00Z');
    s.posts = [{
      id: 'old', at: new Date('2026-11-07T14:00:00Z').toISOString(), channel: 'telegram',
      marketplace: 'shopee', productId: 'shopee:old', name: 'Colmeia Organizadora para Gaveta 10 Nichos',
      price: 20, link: '', niche: 'organizacao', index: 80, ok: true,
    }];
    s.catalog.products = [
      product({ id: 'shopee:new1', name: 'Organizador Colmeia de Roupas Dobrável', niche: 'organizacao', index: 99 }),
      product({ id: 'shopee:other', name: 'Prateleira Organizadora Multiuso', niche: 'organizacao', index: 70 }),
    ];
    expect(pickCandidates(s, config, now, 1, 'geral').map((x) => x.kind === 'shopee' ? x.product.id : x.item.id))
      .toEqual(['shopee:other']);
  });
});

describe('Reclassificação do catálogo persistido', () => {
  it('move produtos infantis antigos para Infantil e mantém os demais nichos', () => {
    const cached = [
      product({ id: 'old-baby', name: 'Kit Brinquedos Educativos para Bebê', niche: 'organizacao' }),
      product({ id: 'home', name: 'Organizador de Gaveta Multiuso', niche: 'organizacao' }),
    ];
    const result = reclassifyCachedCatalog(cached, config);
    expect(result.find((p) => p.id === 'old-baby')?.niche).toBe('infantil');
    expect(result.find((p) => p.id === 'home')?.niche).toBe('organizacao');
  });

  it('não deixa item marcado como Infantil sem classificação migrar para o Geral', () => {
    const cached = [
      product({ id: 'stale-infant', name: 'Produto sem contexto infantil', niche: 'infantil' }),
      product({ id: 'valid-infant', name: 'Fralda descartável tamanho G', niche: 'infantil' }),
    ];
    const result = reclassifyCachedCatalog(cached, config);
    expect(result.map((p) => p.id)).toEqual(['valid-infant']);
  });

  it('aplica a faixa de preço infantil ao reclassificar registros antigos', () => {
    const cached = [
      product({ id: 'too-cheap', name: 'Fralda descartável tamanho G', niche: 'cozinha', price: 10 }),
      product({ id: 'valid', name: 'Fralda descartável tamanho G', niche: 'cozinha', price: 99 }),
    ];
    const result = reclassifyCachedCatalog(cached, config);
    expect(result.map((p) => p.id)).toEqual(['valid']);
    expect(result[0]?.niche).toBe('infantil');
  });
});

describe('Novas buscas infantis', () => {
  it('classifica corretamente os novos termos de busca infantil', () => {
    expect(classifyInfantProduct('Brinquedo sensorial para bebê')).toBe('brinquedos');
    expect(classifyInfantProduct('Tapete de atividades bebê')).toBe('brinquedos');
    expect(classifyInfantProduct('Organizador de carrinho bebê')).toBe('passeio_bebe');
    expect(classifyInfantProduct('Kit alimentação infantil')).toBe('alimentacao_bebe');
  });
});
);
    expect(c).toContain('⭐ 4,8');
    expect(c).toContain('#publi');
    expect(c.length).toBeLessThanOrEqual(1024);
  });
  it('mostra preço anterior confirmado em texto normal, sem tachado', () => {
    const c = buildCaption({ hook: 'Achado', name: 'Produto', price: 69.9, originalPrice: 99.9, discount: 30, link: 'https://s.shopee.com.br/x' });
    expect(c).toContain('De R$ 99,90 por R$ 69,90');
    expect(c).not.toContain('<s>');
    expect(c).toContain('30% de desconto');
  });
  it('sem preço conhecido, não inventa valor', () => {
    const c = buildCaption({ hook: 'x', name: 'y', price: null, link: 'https://s.shopee.com.br/1' });
    expect(c).toContain('Confira o preço atualizado no link');
    expect(c).not.toMatch(/R\$/);
  });
});

describe('Links manuais da Shopee', () => {
  it('reconhece links da Shopee e recusa imitações', () => {
    expect(isShopeeUrl('https://s.shopee.com.br/abc')).toBe(true);
    expect(isShopeeUrl('https://shopee.com.br/Fone-i.1.2')).toBe(true);
    expect(isShopeeUrl('https://shope.ee/abc')).toBe(true);
    expect(isShopeeUrl('https://shopee.com.br.golpe.com/x')).toBe(false);
    expect(isShopeeUrl('http://s.shopee.com.br/abc')).toBe(false);
    expect(isShopeeUrl('https://mercadolivre.com/sec/1')).toBe(false);
  });
  it('lê vários links, com nome e preço opcionais', () => {
    const r = parseLinks('/add https://s.shopee.com.br/a | Ventilador | 1.299,90\nhttps://s.shopee.com.br/b\nhttps://golpe.com/x\ntexto solto');
    expect(r.items).toEqual([
      { link: 'https://s.shopee.com.br/a', title: 'Ventilador', price: 1299.9, originalPrice: null, coupon: null, couponLink: null },
      { link: 'https://s.shopee.com.br/b', title: null, price: null, originalPrice: null, coupon: null, couponLink: null },
    ]);
    expect(r.invalid).toEqual(['https://golpe.com/x']);
  });
  it('tira o nome do produto do endereço da Shopee', () => {
    expect(nameFromShopeeUrl('https://shopee.com.br/Fone-Bluetooth-TWS-com-Case-i.123.456?x=1')).toBe('Fone Bluetooth TWS com Case');
    expect(nameFromShopeeUrl('https://shopee.com.br/')).toBeNull();
  });
  it('extrai o preço anterior real em JSON normal, escapado e com entidades HTML', () => {
    expect(originalPriceFromShopeeHtml('{"price_before_discount":10000000}', 29.90, 70)).toBe(100);
    expect(originalPriceFromShopeeHtml('{\"priceBeforeDiscount\":\"10000000\"}', 29.90, 70)).toBe(100);
    expect(originalPriceFromShopeeHtml('<script>var p = &quot;original_price&quot;: 10000000;</script>', 29.90, 70)).toBe(100);
    expect(originalPriceFromShopeeHtml('{"price_before_discount":10000000}', 29.90, 60)).toBeNull();
    expect(originalPriceFromShopeeHtml('<html>sem preço anterior</html>', 29.90, 70)).toBeNull();
  });
  it('entende preço em formato brasileiro', () => {
    expect(parsePrice('R$ 89,90')).toBe(89.9);
    expect(parsePrice('1.299,90')).toBe(1299.9);
    expect(parsePrice('abc')).toBeNull();
  });
});

describe('Relatórios', () => {
  it('soma por dia, separa o que veio do app e ignora cancelados', () => {
    const t = Date.UTC(2026, 10, 8, 15) / 1000; // 12:00 em Brasília
    const days = aggregate(
      [
        { purchaseTime: t, utmContent: `${APP_TAG}-tg-casa`, orders: [{ orderStatus: 'COMPLETED', items: [{ itemTotalCommission: '5.50' }] }] },
        { purchaseTime: t, utmContent: 'outro', orders: [{ orderStatus: 'PENDING', items: [{ itemTotalCommission: '2' }] }] },
        { purchaseTime: t, utmContent: APP_TAG, orders: [{ orderStatus: 'CANCELLED', items: [{ itemTotalCommission: '9' }] }] },
      ],
      'America/Sao_Paulo',
    );
    expect(days['2026-11-08']).toEqual({ commission: 7.5, orders: 2, appCommission: 5.5, appOrders: 1, pendingCommission: 2, cancelledOrders: 1 });
  });
});

describe('Identidade semântica de produtos', () => {
  it('reconhece a mesma colmeia e o mesmo escorredor com títulos e IDs de vendedores diferentes', () => {
    expect(sameProductIdentity(
      { id: 'shopee:1', name: 'Colmeia Organizadora para Gaveta de Roupas 10 Nichos' },
      { id: 'shopee:99', name: 'Organizador Colmeia Gaveta 10 Nichos Dobrável' },
    )).toBe(true);
    expect(sameProductIdentity(
      { id: 'shopee:2', name: 'Escorredor de Pratos Inox 2 Andares' },
      { id: 'shopee:88', name: 'Escorredor de Louça Aço Inox 2 Andares' },
    )).toBe(true);
  });

  it('não bloqueia produtos diferentes só por pertencerem à mesma categoria', () => {
    expect(sameProductIdentity(
      { id: 'shopee:3', name: 'Organizador de Gaveta com Divisórias' },
      { id: 'shopee:4', name: 'Colmeia Organizadora para Roupas' },
    )).toBe(false);
    expect(sameProductIdentity(
      { id: 'shopee:5', name: 'Escorredor de Pratos Inox 2 Andares' },
      { id: 'shopee:6', name: 'Escorredor de Pratos Inox 1 Andar' },
    )).toBe(false);
  });
});

  it('reconhece equivalentes de outras categorias sem depender de uma lista fixa', () => {
    expect(sameProductIdentity(
      { id: 'shopee:101', name: 'Suporte articulado para celular de mesa ajustável' },
      { id: 'shopee:202', name: 'Suporte de mesa ajustável articulado para telefone' },
    )).toBe(true);
    expect(sameProductIdentity(
      { id: 'shopee:303', name: 'Tapete antiderrapante para cozinha 40x60' },
      { id: 'shopee:404', name: 'Tapete de cozinha antiderrapante 40x60' },
    )).toBe(true);
    expect(sameProductIdentity(
      { id: 'shopee:505', name: 'Garrafa térmica inox 1 litro' },
      { id: 'shopee:606', name: 'Garrafa térmica inox 2 litros' },
    )).toBe(false);
  });

describe('Agendador', () => {
  const at = (iso: string) => new Date(iso);
  const ready = () => {
    const s = emptyState(new Date());
    s.telegram.channelId = -100;
    return s;
  };

  it('respeita pausa, canal, janela, intervalo e teto', () => {
    const noon = at('2026-11-08T15:00:00Z'); // 12:00 Brasília
    expect(shouldPost(ready(), config, noon)).toEqual({ post: true, slots: 1 });
    const paused = ready();
    paused.paused = { telegram: true, reason: 'teste' };
    expect(shouldPost(paused, config, noon).post).toBe(false);
    const noChannel = emptyState(new Date());
    expect(shouldPost(noChannel, config, noon)).toMatchObject({ post: false, reason: expect.stringContaining('canal') });
    expect(shouldPost(ready(), config, at('2026-11-08T07:00:00Z'))).toMatchObject({ post: false, reason: expect.stringContaining('janela') });
    const waiting = ready();
    waiting.channelSchedules.geral.nextPostAt = at('2026-11-08T15:30:00Z').toISOString();
    expect(shouldPost(waiting, config, noon).post).toBe(false);
    const full = ready();
    full.channelSchedules.geral = { day: '2026-11-08', countToday: config.disparo.tetoDiarioPorCanal, nextPostAt: null };
    expect(shouldPost(full, config, noon)).toMatchObject({ post: false, reason: expect.stringContaining('teto') });
  });

  it('zera a contagem no dia seguinte e sorteia o intervalo dentro dos limites', () => {
    const s = ready();
    s.channelSchedules.geral = { day: '2026-11-07', countToday: 20, nextPostAt: null };
    registerPost(s, config, at('2026-11-08T15:00:00Z'), () => 0.5);
    expect(s.channelSchedules.geral.countToday).toBe(1);
    const mins = (new Date(s.channelSchedules.geral.nextPostAt!).getTime() - at('2026-11-08T15:00:00Z').getTime()) / 60000;
    expect(mins).toBeGreaterThanOrEqual(config.disparo.intervaloMinMinutos);
    expect(mins).toBeLessThanOrEqual(config.disparo.intervaloMaxMinutos);
  });


  it('bloqueia duplicata semântica do catálogo mesmo com ID de outro vendedor', () => {
    const s = ready();
    const now = at('2026-11-08T15:00:00Z');
    s.posts = [{
      id: 'old', at: at('2026-11-08T14:00:00Z').toISOString(), channel: 'telegram',
      marketplace: 'shopee', productId: 'shopee:old', name: 'Colmeia Organizadora para Gaveta 10 Nichos',
      price: 20, link: '', niche: 'organizacao', index: 80, ok: true,
    }];
    s.catalog.products = [
      product({ id: 'shopee:new', name: 'Organizador Colmeia Gaveta 10 Nichos Dobrável', niche: 'organizacao' }),
      product({ id: 'shopee:other', name: 'Organizador de Gaveta com Divisórias', niche: 'organizacao', index: 70 }),
    ];
    expect(pickCandidates(s, config, now, 2).map((x) => x.kind === 'shopee' ? x.product.id : x.item.id)).toEqual(['shopee:other']);
  });

  it('aplica a deduplicação também à fila manual', () => {
    const s = ready();
    const now = at('2026-11-08T15:00:00Z');
    s.posts = [{
      id: 'old', at: at('2026-11-08T14:00:00Z').toISOString(), channel: 'telegram',
      marketplace: 'shopee', productId: 'shopee:old', name: 'Escorredor de Pratos Inox 2 Andares',
      price: 80, link: '', niche: 'cozinha', index: 80, ok: true,
    }];
    s.queue = [{
      id: 'manual', link: 'https://s.shopee.com.br/outro-vendedor',
      title: 'Escorredor de Louça Aço Inox 2 Andares', price: 80, image: null,
      addedAt: now.toISOString(), status: 'pendente', target: 'geral',
    }];
    expect(pickCandidates(s, config, now, 1, 'geral')).toHaveLength(0);
  });

  it('mantém agendas e catálogo separados entre Geral e Infantil', () => {
    const s = ready();
    s.telegram.infantilChannelId = -200;
    const now = at('2026-11-08T15:00:00Z');
    s.catalog.products = [
      product({ id: 'org', niche: 'organizacao' }),
      product({ id: 'inf', niche: 'infantil', name: 'Fralda descartável tamanho G' }),
    ];
    expect(shouldPost(s, config, now, 'geral').post).toBe(true);
    expect(shouldPost(s, config, now, 'infantil').post).toBe(true);
    expect(pickCandidates(s, config, now, 2, 'geral').map(x => x.kind === 'shopee' ? x.product.id : x.item.id)).toEqual(['org']);
    expect(pickCandidates(s, config, now, 2, 'infantil').map(x => x.kind === 'shopee' ? x.product.id : x.item.id)).toEqual(['inf']);
    registerPost(s, config, now, () => 0.5, 'infantil');
    expect(s.channelSchedules.infantil.countToday).toBe(1);
    expect(s.channelSchedules.geral.countToday).toBe(0);
  });

  it('prioriza seus links, alterna nichos e não repete produto recente', () => {
    const s = ready();
    const now = at('2026-11-08T15:00:00Z');
    s.catalog.products = [
      product({ id: 'shopee:a', niche: config.nichos[0].id, index: 90 }),
      product({ id: 'shopee:b', name: 'Caixa organizadora multiuso com tampa', niche: config.nichos[0].id, index: 85 }),
      product({ id: 'shopee:c', niche: config.nichos[1].id, index: 60 }),
    ];
    s.posts = [{ id: 'x', at: at('2026-11-08T14:00:00Z').toISOString(), channel: 'telegram', marketplace: 'shopee', productId: 'shopee:a', name: 'a', price: 1, link: '', niche: config.nichos[0].id, index: 90, ok: true }];
    s.queue = [{ id: 'm1', link: 'https://s.shopee.com.br/1', title: null, price: null, image: null, addedAt: now.toISOString(), status: 'pendente' }];
    const picks = pickCandidates(s, config, now, 3);
    expect(picks[0]?.kind).toBe('manual'); // links enviados pela dona do canal têm prioridade
    const ids = picks.filter((p) => p.kind === 'shopee').map((p) => (p as { product: Product }).product.id);
    expect(ids).not.toContain('shopee:a'); // postado há 1 h
    expect(ids[0]).toBe('shopee:c'); // segundo nicho ativo está há mais tempo sem post
    expect(ids).toContain('shopee:b');
  });
});

describe('Configuração', () => {
  it('o arquivo padrão é válido', () => {
    expect(() => validateConfig(config)).not.toThrow();
  });
  it('recusa configuração errada com mensagem clara', () => {
    const bad = structuredClone(config);
    bad.disparo.janelaInicio = '9h';
    bad.filtros.precoMaximo = 1;
    expect(() => validateConfig(bad)).toThrow(/janelaInicio[\s\S]*precoMaximo/);
  });
  it('lê segredos do ambiente', () => {
    const env = loadEnv({ SHOPEE_APP_ID: ' 1 ', SHOPEE_SECRET: '', TELEGRAM_OWNER_ID: '123', DASHBOARD_PASSWORD: 'x' } as NodeJS.ProcessEnv);
    expect(env.shopeeAppId).toBe('1');
    expect(env.shopeeSecret).toBeNull();
    expect(env.telegramOwnerId).toBe(123);
  });
});


describe('Regressões da deduplicação', () => {
  it('não confunde variantes quando um número coincide e outro muda', () => {
    expect(sameProductIdentity(
      { id: 'shopee:a', name: 'Escorredor inox 2 andares 10 pratos' },
      { id: 'shopee:b', name: 'Escorredor inox 3 andares 10 pratos' },
    )).toBe(false);
  });

  it('não bloqueia link manual de um canal por postagem do outro canal', () => {
    const s = emptyState(new Date());
    const now = new Date('2026-11-08T15:00:00Z');
    s.telegram.channelId = -100;
    s.telegram.infantilChannelId = -200;
    s.posts = [{
      id: 'old', at: new Date('2026-11-08T14:00:00Z').toISOString(), channel: 'telegram',
      marketplace: 'shopee', productId: 'manual:mesmo-link', name: 'Produto sem título',
      price: null, link: 'https://s.shopee.com.br/mesmo', niche: 'organizacao', index: null, ok: true,
    }];
    s.queue = [{
      id: 'infantil', link: 'https://s.shopee.com.br/mesmo', title: null, price: null,
      image: null, addedAt: now.toISOString(), status: 'pendente', target: 'infantil',
    }];
    expect(pickCandidates(s, config, now, 1, 'infantil')).toHaveLength(1);
  });

  it('não seleciona duas vezes o mesmo link sem título na fila do mesmo canal', () => {
    const s = emptyState(new Date());
    const now = new Date('2026-11-08T15:00:00Z');
    s.telegram.channelId = -100;
    s.queue = [1, 2].map((n) => ({
      id: String(n), link: 'https://s.shopee.com.br/igual', title: null, price: null,
      image: null, addedAt: now.toISOString(), status: 'pendente' as const, target: 'geral' as const,
    }));
    expect(pickCandidates(s, config, now, 2, 'geral')).toHaveLength(1);
  });
});


describe('Diversidade de produtos e famílias saturadas', () => {
  it('não publica outro escorredor quando um escorredor saiu nos últimos cinco dias', () => {
    const s = emptyState(new Date());
    s.telegram.channelId = -100;
    const now = new Date('2026-11-08T15:00:00Z');
    s.posts = [{
      id: 'old', at: new Date('2026-11-07T14:00:00Z').toISOString(), channel: 'telegram',
      marketplace: 'shopee', productId: 'shopee:old', name: 'Escorredor de Pratos Inox 2 Andares',
      price: 80, link: '', niche: 'cozinha', index: 80, ok: true,
    }];
    s.catalog.products = [
      product({ id: 'shopee:new1', name: 'Escorredor de Louça Retrátil para Pia', niche: 'cozinha', index: 99 }),
      product({ id: 'shopee:new2', name: 'Escorredor de Pratos Dobrável', niche: 'cozinha', index: 98 }),
      product({ id: 'shopee:other', name: 'Porta Temperos Giratório', niche: 'cozinha', index: 70 }),
    ];
    expect(pickCandidates(s, config, now, 1, 'geral').map((x) => x.kind === 'shopee' ? x.product.id : x.item.id))
      .toEqual(['shopee:other']);
  });

  it('não publica outra colmeia quando uma colmeia saiu nos últimos cinco dias', () => {
    const s = emptyState(new Date());
    s.telegram.channelId = -100;
    const now = new Date('2026-11-08T15:00:00Z');
    s.posts = [{
      id: 'old', at: new Date('2026-11-07T14:00:00Z').toISOString(), channel: 'telegram',
      marketplace: 'shopee', productId: 'shopee:old', name: 'Colmeia Organizadora para Gaveta 10 Nichos',
      price: 20, link: '', niche: 'organizacao', index: 80, ok: true,
    }];
    s.catalog.products = [
      product({ id: 'shopee:new1', name: 'Organizador Colmeia de Roupas Dobrável', niche: 'organizacao', index: 99 }),
      product({ id: 'shopee:other', name: 'Prateleira Organizadora Multiuso', niche: 'organizacao', index: 70 }),
    ];
    expect(pickCandidates(s, config, now, 1, 'geral').map((x) => x.kind === 'shopee' ? x.product.id : x.item.id))
      .toEqual(['shopee:other']);
  });
});

describe('Reclassificação do catálogo persistido', () => {
  it('move produtos infantis antigos para Infantil e mantém os demais nichos', () => {
    const cached = [
      product({ id: 'old-baby', name: 'Kit Brinquedos Educativos para Bebê', niche: 'organizacao' }),
      product({ id: 'home', name: 'Organizador de Gaveta Multiuso', niche: 'organizacao' }),
    ];
    const result = reclassifyCachedCatalog(cached, config);
    expect(result.find((p) => p.id === 'old-baby')?.niche).toBe('infantil');
    expect(result.find((p) => p.id === 'home')?.niche).toBe('organizacao');
  });

  it('não deixa item marcado como Infantil sem classificação migrar para o Geral', () => {
    const cached = [
      product({ id: 'stale-infant', name: 'Produto sem contexto infantil', niche: 'infantil' }),
      product({ id: 'valid-infant', name: 'Fralda descartável tamanho G', niche: 'infantil' }),
    ];
    const result = reclassifyCachedCatalog(cached, config);
    expect(result.map((p) => p.id)).toEqual(['valid-infant']);
  });

  it('aplica a faixa de preço infantil ao reclassificar registros antigos', () => {
    const cached = [
      product({ id: 'too-cheap', name: 'Fralda descartável tamanho G', niche: 'cozinha', price: 10 }),
      product({ id: 'valid', name: 'Fralda descartável tamanho G', niche: 'cozinha', price: 99 }),
    ];
    const result = reclassifyCachedCatalog(cached, config);
    expect(result.map((p) => p.id)).toEqual(['valid']);
    expect(result[0]?.niche).toBe('infantil');
  });
});

describe('Novas buscas infantis', () => {
  it('classifica corretamente os novos termos de busca infantil', () => {
    expect(classifyInfantProduct('Brinquedo sensorial para bebê')).toBe('brinquedos');
    expect(classifyInfantProduct('Tapete de atividades bebê')).toBe('brinquedos');
    expect(classifyInfantProduct('Organizador de carrinho bebê')).toBe('passeio_bebe');
    expect(classifyInfantProduct('Kit alimentação infantil')).toBe('alimentacao_bebe');
  });
});
