/**
 * Modo demonstração: simula Shopee, Telegram e imagens sem chamar nada real.
 * Usado nos testes e para ver o painel funcionando antes de ter as credenciais.
 * Os dados daqui são fictícios e o painel mostra a etiqueta "DEMONSTRAÇÃO".
 */
import sharp from 'sharp';
import type { FetchLike } from './shopee.ts';

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

const hash = (s: string) => {
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
};

const NAMES: Record<string, string[]> = {
  ventilador: ['Ventilador de Mesa 40cm Silencioso 3 Velocidades', 'Ventilador de Coluna 6 Pás Turbo', 'Mini Ventilador Portátil USB Recarregável'],
  climatizador: ['Climatizador de Ar Portátil 3 em 1', 'Climatizador Evaporativo 6 Litros'],
  'umidificador de ar': ['Umidificador de Ar Ultrassônico 2,5L', 'Umidificador Difusor Aromatizador LED'],
  'fone bluetooth': ['Fone Bluetooth TWS com Case Carregador', 'Fone Bluetooth Esportivo À Prova de Suor'],
  'caixa de som bluetooth': ['Caixa de Som Bluetooth Portátil 20W', 'Caixa de Som Bluetooth À Prova D’Água'],
  'fone tws': ['Fone TWS Cancelamento de Ruído', 'Fone TWS Gamer Baixa Latência'],
  'lâmpada inteligente': ['Lâmpada Inteligente Wi-Fi RGB 10W', 'Kit 2 Lâmpadas Inteligentes Alexa'],
  'tomada inteligente wifi': ['Tomada Inteligente Wi-Fi 16A', 'Tomada Inteligente com Medidor de Consumo'],
  'luminária led': ['Luminária de Mesa LED Recarregável', 'Fita LED RGB 5m com Controle'],
  'aspirador de pó': ['Aspirador de Pó Vertical 2 em 1', 'Aspirador Portátil Sem Fio'],
  'ssd 1tb': ['SSD 1TB SATA III 2,5"', 'SSD NVMe M.2 1TB'],
  'memória ram': ['Memória RAM 8GB DDR4 3200MHz', 'Memória RAM 16GB DDR4 Notebook'],
  'carregador turbo': ['Carregador Turbo USB-C 20W', 'Carregador Turbo 65W GaN 3 Portas'],
  'suporte para celular': ['Suporte de Celular para Mesa Articulado', 'Suporte Veicular Magnético'],
};

function offersFor(keyword: string, sortType: number) {
  const names = NAMES[keyword] ?? [`Produto ${keyword}`];
  return names.map((name, i) => offer(`${keyword}#${i}`, name, sortType));
}

const byId = new Map<string, ReturnType<typeof offer>>();

function offer(key: string, name: string, sortType = 2) {
  const h = hash(key);
  const itemId = 10_000_000 + (h % 89_999_999);
  const price = 79 + (h % 420) + 0.9;
  const o = {
    itemId,
    productName: name,
    productLink: `https://shopee.com.br/product/demo/${itemId}`,
    offerLink: `https://s.shopee.com.br/demo-offer-${itemId}`,
    imageUrl: demoImageUri(itemId),
    priceMin: price.toFixed(2),
    priceMax: (price * 1.1).toFixed(2),
    priceDiscountRate: 10 + (h % 50),
    sales: 80 + (h % 25_000),
    ratingStar: (4.6 + (h % 5) / 10).toFixed(1),
    commissionRate: ((sortType === 5 ? 8 : 4) + (h % 9)) / 100 + '',
    shopName: 'Loja Demonstração',
  };
  byId.set(String(itemId), o);
  return o;
}

function demoSvg(id: string | number) {
  const h = hash(String(id));
  const colors = ['#DBEAFE', '#E0E7FF', '#FCE7F3', '#DCFCE7', '#FEF3C7', '#E5E7EB'];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600"><rect width="600" height="600" fill="${colors[h % colors.length]}"/><circle cx="300" cy="300" r="170" fill="#ffffff" fill-opacity="0.7"/><rect x="220" y="220" width="160" height="160" rx="32" fill="#2563EB" fill-opacity="0.85"/></svg>`;
}

/** Imagem embutida (data URI): funciona no robô e no painel sem depender de internet. */
function demoImageUri(id: string | number) {
  return `data:image/svg+xml;base64,${Buffer.from(demoSvg(id)).toString('base64')}`;
}

async function demoImage(id: string) {
  return sharp(Buffer.from(demoSvg(id))).png().toBuffer();
}

export interface DemoLog {
  telegram: { method: string; body: unknown }[];
}

export function createDemoFetch(log: DemoLog = { telegram: [] }): FetchLike {
  let updatesServed = false;
  return async (url, init) => {
    const u = String(url);
    if (u.startsWith('data:image/')) return fetch(u);
    if (u.startsWith('https://open-api.affiliate.shopee.com.br/graphql')) {
      const body = JSON.parse(String(init?.body ?? '{}')) as { query: string };
      const q = body.query;
      if (q.includes('generateShortLink')) {
        const origin = q.match(/originUrl: "([^"]+)"/)?.[1] ?? '';
        return json({ data: { generateShortLink: { shortLink: `https://s.shopee.com.br/demo${hash(origin).toString(36)}` } } });
      }
      if (q.includes('conversionReport')) {
        const start = Number(q.match(/purchaseTimeStart: (\d+)/)?.[1]);
        const end = Number(q.match(/purchaseTimeEnd: (\d+)/)?.[1]);
        const nodes = [];
        let k = 0;
        for (let t = start + 3600; t < end; t += 9 * 3600, k++) {
          const h = hash(String(t));
          nodes.push({
            purchaseTime: t,
            conversionId: t,
            totalCommission: ((h % 900) / 100 + 1).toFixed(2),
            utmContent: k % 3 === 0 ? 'outro' : 'achatech-tg-casa',
            orders: [{ orderId: `o${t}`, orderStatus: h % 7 === 0 ? 'CANCELLED' : h % 2 ? 'COMPLETED' : 'PENDING', items: [{ itemTotalCommission: ((h % 900) / 100 + 1).toFixed(2) }] }],
          });
        }
        return json({ data: { conversionReport: { nodes, pageInfo: { hasNextPage: false } } } });
      }
      if (q.includes('productOfferV2')) {
        const itemId = q.match(/itemId: (\d+)/)?.[1];
        if (itemId) {
          const o = byId.get(itemId);
          return json({ data: { productOfferV2: { nodes: o ? [o] : [], pageInfo: { page: 1, limit: 1, hasNextPage: false } } } });
        }
        const keyword = JSON.parse(q.match(/keyword: ("(?:[^"\\]|\\.)*")/)?.[1] ?? '""') as string;
        const sortType = Number(q.match(/sortType: (\d+)/)?.[1] ?? 2);
        return json({ data: { productOfferV2: { nodes: offersFor(keyword, sortType), pageInfo: { page: 1, limit: 40, hasNextPage: false } } } });
      }
      return json({ errors: [{ message: 'consulta desconhecida na demonstração' }] });
    }
    if (u.startsWith('https://api.telegram.org/bot')) {
      const method = u.split('/').pop()!;
      const body = init?.body instanceof FormData ? Object.fromEntries([...init.body.entries()].map(([k, v]) => [k, typeof v === 'string' ? v : '[arquivo]'])) : JSON.parse(String(init?.body ?? '{}'));
      log.telegram.push({ method, body });
      if (method === 'getMe') return json({ ok: true, result: { id: 999, username: 'achatech_demo_bot' } });
      if (method === 'getUpdates') {
        if (updatesServed) return json({ ok: true, result: [] });
        updatesServed = true;
        return json({
          ok: true,
          result: [
            { update_id: 1, message: { message_id: 1, chat: { id: 111, type: 'private' }, from: { id: 111, first_name: 'André' }, text: '/start' } },
            {
              update_id: 2,
              my_chat_member: { chat: { id: -100123, type: 'channel', title: 'Achadinhos Tech (demonstração)' }, from: { id: 111 }, new_chat_member: { status: 'administrator', user: { id: 999 } } },
            },
            { update_id: 3, message: { message_id: 2, chat: { id: 111, type: 'private' }, from: { id: 111 }, text: 'https://s.shopee.com.br/demoLink1 | Organizador de Gaveta Demonstração | 189,90\nhttps://s.shopee.com.br/demoLink2' } },
          ],
        });
      }
      return json({ ok: true, result: { message_id: log.telegram.length } });
    }
    if (u.startsWith('https://demo.achatech.local/img/')) {
      const buf = await demoImage(u);
      return new Response(new Uint8Array(buf), { status: 200, headers: { 'content-type': 'image/png' } });
    }
    if (u.startsWith('https://s.shopee.com.br/demoLink')) {
      // simula a página do produto para onde o link de afiliado redireciona
      return new Response(
        `<html><head><meta property="og:title" content="Luminária LED Recarregável de Mesa | Shopee Brasil"><meta property="og:image" content="${demoImageUri(u)}"></head></html>`,
        { status: 200, headers: { 'content-type': 'text/html' } },
      );
    }
    return new Response('not found', { status: 404 });
  };
}
