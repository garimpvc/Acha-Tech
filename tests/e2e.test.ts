import { describe, expect, it } from 'vitest';

import { runOnce } from '../src/run.ts';
import { createDemoFetch, type DemoLog } from '../src/demo.ts';
import { loadConfig } from '../src/config.ts';
import { open, seal } from '../src/crypto.ts';
import { emptyState, normalizeState } from '../src/state.ts';
import type { Env, State } from '../src/types.ts';
import { localDay } from '../src/time.ts';
import { parseLinks } from '../src/shopeelink.ts';

const config = loadConfig();

function makeMemoryStore() {
  let raw: string | null = null;
  return {
    loadState: async (password: string, now: Date, demo: boolean) =>
      raw ? normalizeState(await open<State>(JSON.parse(raw), password), now, demo) : emptyState(now, demo),
    saveState: async (state: State, password: string) => { raw = JSON.stringify(await seal(state, password)); },
    getRaw: () => raw,
  };
}

const env: Env = { shopeeAppId: 'demo', shopeeSecret: 'demo', telegramToken: 'demo', telegramOwnerId: null, dashboardPassword: 'teste', anthropicKey: null, demo: true };

describe('Um dia inteiro do robô (simulado)', () => {
  it('aceita link de afiliado sem nome, preço ou imagem informados', () => {
    const parsed = parseLinks('https://s.shopee.com.br/meuLinkAfiliado');
    expect(parsed.invalid).toHaveLength(0);
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0]).toMatchObject({
      link: 'https://s.shopee.com.br/meuLinkAfiliado',
      title: null,
      price: null,
      originalPrice: null,
      coupon: null,
      couponLink: null,
    });
  });
  it('conecta, monta catálogo, posta dentro das regras e salva tudo criptografado', async () => {
    const memory = makeMemoryStore();
    const log: DemoLog = { telegram: [] };
    const fetcher = createDemoFetch(log);
    let seed = 1;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

    let state: State | null = null;
    // Simula o dia do robô; o agendamento real do GitHub Actions roda a cada 5 min.
    const start = new Date('2026-11-08T11:00:00Z').getTime();
    for (let t = start; t <= start + 14 * 3600_000; t += 15 * 60_000) {
      state = await runOnce({ config, env, ...memory, fetcher, now: () => new Date(t), random, sleep: async () => {} });
    }
    const s = state!;

    // conexão automática pelo Telegram
    expect(s.telegram.ownerId).toBe(111);
    expect(s.telegram.channelId).toBe(-100123);

    // catálogo filtrado e ordenado
    expect(s.catalog.products.length).toBeGreaterThan(10);
    for (const p of s.catalog.products) {
      expect(p.rating!).toBeGreaterThanOrEqual(config.filtros.notaMinima);
      expect(p.price!).toBeGreaterThanOrEqual(config.filtros.precoMinimo);
      expect(p.price!).toBeLessThanOrEqual(config.filtros.precoMaximo);
    }

    // posts: dentro da janela, sem passar do teto, sem repetir, intervalo mínimo respeitado
    const ok = s.posts.filter((p) => p.ok);
    expect(ok.length).toBeGreaterThan(5);
    expect(ok.length).toBeLessThanOrEqual(config.disparo.tetoDiarioPorCanal);
    expect(s.posts.every((p) => p.ok)).toBe(true);
    const ids = ok.map((p) => p.productId);
    expect(new Set(ids).size).toBe(ids.length);
    for (const p of ok) {
      const h = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', hour: 'numeric', hourCycle: 'h23' }).format(new Date(p.at)));
      expect(h).toBeGreaterThanOrEqual(8);
      expect(h).toBeLessThan(22);
    }
    for (let i = 1; i < ok.length; i++) {
      const gap = (new Date(ok[i].at).getTime() - new Date(ok[i - 1].at).getTime()) / 60000;
      expect(gap).toBeGreaterThanOrEqual(config.disparo.intervaloMinMinutos);
    }
    // os links que você mandou ao bot saem primeiro, exatamente como vieram
    expect(ok[0].link).toBe('https://s.shopee.com.br/demoLink1');
    expect(ok[1].link).toBe('https://s.shopee.com.br/demoLink2');
    expect(ok[0].name).toBe('Ventilador Turbo Demonstração'); // nome que você mandou
    expect(ok[0].price).toBe(189.9);
    expect(ok[1].name).toBe('Luminária LED Recarregável de Mesa'); // nome lido da página
    expect(s.queue.every((q) => q.status === 'postado')).toBe(true);
    // links da Shopee com rastreio do app
    expect(ok.every((p) => p.link.startsWith('https://s.shopee.com.br/'))).toBe(true);

    // o que foi enviado ao Telegram: fotos com legenda e botão
    const photos = log.telegram.filter((c) => c.method === 'sendPhoto');
    expect(photos.length).toBe(ok.length);
    const first = photos[0].body as Record<string, unknown>;
    expect(first.chat_id).toBe(-100123);
    expect(first.caption).toContain('#publi');
    expect(String(first.photo)).toMatch(/^data:image\//); // Worker usa a imagem do produto; CLI pode renderizar arte

    // resumo diário enviado uma única vez
    const summaries = log.telegram.filter((c) => c.method === 'sendMessage' && String((c.body as { text: string }).text).includes('Resumo do dia'));
    expect(summaries).toHaveLength(1);
    expect(s.reports.lastSummaryDay).toBe(localDay(new Date(start), 'America/Sao_Paulo'));

    // relatório agregado
    expect(Object.keys(s.reports.days).length).toBeGreaterThan(5);

    // arquivo salvo só abre com a senha
    const sealed = JSON.parse(memory.getRaw()!);
    expect(JSON.stringify(sealed)).not.toContain('Ventilador');
    const reopened = await open<State>(sealed, 'teste');
    expect(reopened.posts.length).toBe(s.posts.length);
  }, 120_000);

  it('sem credenciais, roda sem quebrar e mostra o que falta', async () => {
    const memory = makeMemoryStore();
    const s = await runOnce({
      config,
      env: { ...env, shopeeAppId: null, shopeeSecret: null, telegramToken: null, demo: false },
      ...memory,
      fetcher: async () => new Response('nada', { status: 500 }),
    });
    expect(s.health.shopee?.ok).toBe(false);
    expect(s.health.shopee?.msg).toContain('Modo manual');
    expect(s.health.telegram?.msg).toContain('TELEGRAM_BOT_TOKEN');
    expect(s.posts).toHaveLength(0);
  });

  it('DRY_RUN não chama o Telegram nem publica, mesmo com token configurado', async () => {
    const memory = makeMemoryStore();
    let externalCalls = 0;
    const s = await runOnce({
      config,
      env: { ...env, shopeeAppId: null, shopeeSecret: null, telegramToken: 'token-configurado', demo: false },
      ...memory,
      dryRun: true,
      fetcher: async () => {
        externalCalls++;
        return new Response('não deveria ser chamado', { status: 500 });
      },
      now: () => new Date('2026-12-17T15:00:00Z'),
      sleep: async () => {},
    });
    expect(externalCalls).toBe(0);
    expect(s.posts).toHaveLength(0);
    expect(s.health.telegram?.msg).toContain('DRY_RUN ativo');
    expect(s.logs.some((entry) => entry.message.includes('nenhuma publicação foi enviada'))).toBe(true);
  });

  it('sem a Open API, posta os links que você mandou (modo manual)', async () => {
    const memory = makeMemoryStore();
    const log: DemoLog = { telegram: [] };
    const s = await runOnce({
      config,
      env: { ...env, shopeeAppId: null, shopeeSecret: null },
      ...memory,
      fetcher: createDemoFetch(log),
      now: () => new Date('2026-11-08T15:00:00Z'),
      sleep: async () => {},
    });
    expect(s.catalog.products).toHaveLength(0);
    expect(s.posts).toHaveLength(1);
    expect(s.posts[0]).toMatchObject({ ok: true, link: 'https://s.shopee.com.br/demoLink1' });
    expect(s.queue.filter((q) => q.status === 'pendente')).toHaveLength(1);
    const reply = log.telegram.find((c) => c.method === 'sendMessage' && String((c.body as { text: string }).text).includes('produto(s) na fila'));
    expect(reply).toBeTruthy();
  });

  it('pausa sozinho depois de falhas seguidas e avisa você', async () => {
    const memory = makeMemoryStore();
    const log: DemoLog = { telegram: [] };
    const demo = createDemoFetch(log);
    const failing: typeof demo = async (url, init) => {
      if (String(url).endsWith('/sendPhoto') || String(url).endsWith('/sendMessage')) {
        const isOwnerMsg = String(url).endsWith('/sendMessage') && !String(init?.body).includes('-100123');
        if (!isOwnerMsg) return new Response(JSON.stringify({ ok: false, description: 'Forbidden: bot is not a member' }), { status: 403 });
      }
      return demo(url, init);
    };
    const cfg = structuredClone(config);
    cfg.disparo.intervaloMinMinutos = 1;
    cfg.disparo.intervaloMaxMinutos = 1;
    let s: State | null = null;
    const start = new Date('2026-11-08T15:00:00Z').getTime();
    for (let i = 0; i < 6; i++) {
      s = await runOnce({ config: cfg, env, ...memory, fetcher: failing, now: () => new Date(start + i * 15 * 60_000), sleep: async () => {} });
    }
    expect(s!.paused.telegram).toBe(true);
    expect(s!.paused.reason).toContain('falhas');
    expect(s!.posts.filter((p) => !p.ok).length).toBe(cfg.disparo.pausarAposFalhasSeguidas);
    expect(log.telegram.some((c) => c.method === 'sendMessage' && String((c.body as { text: string }).text).includes('Pausei'))).toBe(true);
  }, 60_000);
});
