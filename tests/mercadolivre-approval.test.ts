import { describe, expect, it, vi } from 'vitest';
import { handleUpdates } from '../src/bot.ts';
import { emptyState } from '../src/store.ts';
import type { Config, Env } from '../src/types.ts';
import type { TelegramClient, TgUpdate } from '../src/telegram.ts';

const now = new Date('2026-12-19T15:00:00.000Z');

function setup(niche: 'geral' | 'infantil' = 'infantil') {
  const state = emptyState(now);
  state.telegram.ownerId = 123;
  state.telegram.channelId = -1001;
  state.telegram.infantilChannelId = -1002;
  state.mercadoLivrePending.push({
    id: 'draft-1',
    affiliateUrl: 'https://meli.la/affiliate',
    productUrl: 'https://www.mercadolivre.com.br/produto/p/MLB123',
    name: 'Patinete infantil',
    price: 52.9,
    originalPrice: 78.99,
    rating: 4.6,
    sales: 50000,
    niche,
    image: 'https://http2.mlstatic.com/D_NQ_123.webp',
    caption: 'Oferta de teste',
    createdAt: now.toISOString(),
    publicationStatus: 'pendente',
  });
  const tg = {
    sendMessage: vi.fn().mockResolvedValue(undefined),
    sendOffer: vi.fn().mockResolvedValue({ message_id: 99 }),
    sendText: vi.fn().mockResolvedValue({ message_id: 100 }),
  } as unknown as TelegramClient;
  const config = {} as Config;
  const env = { telegramOwnerId: null } as Env;
  return { state, tg, config, env };
}

function update(text: string): TgUpdate[] {
  return [{
    update_id: 1,
    message: {
      message_id: 1,
      chat: { id: 123, type: 'private' },
      from: { id: 123 },
      text,
    },
  }];
}

describe('aprovação de ofertas Mercado Livre', () => {
  it('publica somente após comando explícito e no canal sugerido', async () => {
    const { state, tg, config, env } = setup('infantil');
    const persist = vi.fn().mockResolvedValue(undefined);
    await handleUpdates(update('/mlaprovar draft-1'), state, config, env, tg, now, persist);

    expect(persist).toHaveBeenCalledOnce();
    expect(persist.mock.invocationCallOrder[0]).toBeLessThan((tg.sendOffer as unknown as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0]);
    expect(tg.sendOffer).toHaveBeenCalledWith(
      -1002,
      'Oferta de teste',
      'https://meli.la/affiliate',
      'Ver no Mercado Livre',
      'https://http2.mlstatic.com/D_NQ_123.webp',
    );
    expect(state.mercadoLivrePending).toHaveLength(0);
    expect(state.mercadoLivrePublishedLinks).toEqual(['https://meli.la/affiliate']);
  });

  it('direciona oferta Geral ao canal Geral', async () => {
    const { state, tg, config, env } = setup('geral');
    state.mercadoLivrePending[0].image = null;
    await handleUpdates(update('/mlaprovar draft-1'), state, config, env, tg, now, async () => {});
    expect(tg.sendText).toHaveBeenCalledWith(-1001, 'Oferta de teste', 'https://meli.la/affiliate', 'Ver no Mercado Livre');
    expect(state.mercadoLivrePublishedLinks).toContain('https://meli.la/affiliate');
  });

  it('não envia se não conseguir salvar o bloqueio contra duplicidade', async () => {
    const { state, tg, config, env } = setup();
    await handleUpdates(update('/mlaprovar draft-1'), state, config, env, tg, now, async () => { throw new Error('disco indisponível'); });
    expect(tg.sendOffer).not.toHaveBeenCalled();
    expect(tg.sendText).not.toHaveBeenCalled();
    expect(state.mercadoLivrePending[0].publicationStatus).toBe('pendente');
  });

  it('bloqueia nova tentativa quando o envio anterior ficou incerto', async () => {
    const { state, tg, config, env } = setup();
    state.mercadoLivrePending[0].publicationStatus = 'publicando';
    await handleUpdates(update('/mlaprovar draft-1'), state, config, env, tg, now, async () => {});
    expect(tg.sendOffer).not.toHaveBeenCalled();
    expect(tg.sendText).not.toHaveBeenCalled();
    expect(state.mercadoLivrePending).toHaveLength(1);
  });

  it('não permite cancelar uma oferta cujo envio já começou', async () => {
    const { state, tg, config, env } = setup();
    state.mercadoLivrePending[0].publicationStatus = 'publicando';
    await handleUpdates(update('/mlcancelar draft-1'), state, config, env, tg, now, async () => {});
    expect(state.mercadoLivrePending).toHaveLength(1);
  });

  it('não publica prévia expirada', async () => {
    const { state, tg, config, env } = setup();
    state.mercadoLivrePending[0].createdAt = new Date(now.getTime() - 31 * 60_000).toISOString();

    await handleUpdates(update('/mlaprovar draft-1'), state, config, env, tg, now, async () => {});

    expect(tg.sendOffer).not.toHaveBeenCalled();
    expect(tg.sendText).not.toHaveBeenCalled();
    expect(state.mercadoLivrePending).toHaveLength(0);
  });

  it('cancela uma prévia sem publicar', async () => {
    const { state, tg, config, env } = setup();
    await handleUpdates(update('/mlcancelar draft-1'), state, config, env, tg, now, async () => {});

    expect(tg.sendOffer).not.toHaveBeenCalled();
    expect(tg.sendText).not.toHaveBeenCalled();
    expect(state.mercadoLivrePending).toHaveLength(0);
  });

  it('bloqueia publicação quando o canal sugerido não está conectado', async () => {
    const { state, tg, config, env } = setup('infantil');
    state.telegram.infantilChannelId = null;

    await handleUpdates(update('/mlaprovar draft-1'), state, config, env, tg, now, async () => {});

    expect(tg.sendOffer).not.toHaveBeenCalled();
    expect(tg.sendText).not.toHaveBeenCalled();
    expect(state.mercadoLivrePending).toHaveLength(1);
  });

  
  it('consulta prévia com publicação incerta sem reenviar', async () => {
    const { state, tg, config, env } = setup();
    state.mercadoLivrePending[0].publicationStatus = 'publicando';

    await handleUpdates(update('/mlstatus draft-1'), state, config, env, tg, now, async () => {});

    expect(tg.sendMessage).toHaveBeenCalledWith(
      123,
      expect.stringContaining('PUBLICAÇÃO INCERTA'),
    );
    expect(tg.sendOffer).not.toHaveBeenCalled();
    expect(tg.sendText).not.toHaveBeenCalled();
    expect(state.mercadoLivrePending).toHaveLength(1);
  });
});
