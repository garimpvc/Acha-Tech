import { describe, expect, it, vi } from 'vitest';
import { persistShopeeFeedSnapshot } from '../src/shopee-feed-persistence.ts';

describe('persistShopeeFeedSnapshot', () => {
  it('saves cache and checkpoint together in one whole-state write', async () => {
    const save = vi.fn(async (_state: { shopeeFeed?: unknown }) => {});
    const cache = { feedId: 'feed-1', items: { '10': { itemId: '10' } } };
    const checkpoint = { feedId: 'feed-1', nextOffset: 500 };

    const next = await persistShopeeFeedSnapshot(
      { version: 1, unrelated: 'preserved' },
      cache,
      checkpoint,
      '2026-12-22T12:00:00.000Z',
      save,
    );

    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(next);
    expect(next.shopeeFeed).toEqual({ cache, checkpoint, savedAt: '2026-12-22T12:00:00.000Z' });
    expect(next.unrelated).toBe('preserved');
  });

  it('does not mutate the previous state', async () => {
    const previous = { version: 1, shopeeFeed: null };
    const save = vi.fn(async () => {});
    const next = await persistShopeeFeedSnapshot(previous, { items: {} }, { nextOffset: 0 }, '2026-12-22T12:00:00Z', save);

    expect(previous.shopeeFeed).toBeNull();
    expect(next).not.toBe(previous);
  });

  it('keeps previous state unchanged if the writer fails', async () => {
    const previous = { version: 1, shopeeFeed: null };
    const save = vi.fn(async () => { throw new Error('disk write failed'); });

    await expect(
      persistShopeeFeedSnapshot(previous, { items: { a: 1 } }, { nextOffset: 500 }, '2026-12-22T12:00:00Z', save),
    ).rejects.toThrow('disk write failed');

    expect(previous.shopeeFeed).toBeNull();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('rejects invalid timestamps before attempting a write', async () => {
    const save = vi.fn(async () => {});
    await expect(
      persistShopeeFeedSnapshot({ version: 1 }, {}, {}, 'not-a-date', save),
    ).rejects.toThrow('Invalid Shopee feed snapshot timestamp');
    expect(save).not.toHaveBeenCalled();
  });

  it('replaces an older snapshot as a whole, never mixing generations', async () => {
    const save = vi.fn(async () => {});
    const previous = {
      version: 1,
      shopeeFeed: {
        cache: { feedId: 'old', items: { old: true } },
        checkpoint: { feedId: 'old', nextOffset: 9000 },
        savedAt: '2026-12-21T12:00:00Z',
      },
    };

    const next = await persistShopeeFeedSnapshot(
      previous,
      { feedId: 'new', items: { fresh: true } },
      { feedId: 'new', nextOffset: 500 },
      '2026-12-22T12:00:00Z',
      save,
    );

    expect(next.shopeeFeed?.cache).toEqual({ feedId: 'new', items: { fresh: true } });
    expect(next.shopeeFeed?.checkpoint).toEqual({ feedId: 'new', nextOffset: 500 });
    expect(previous.shopeeFeed?.cache.feedId).toBe('old');
  });
});
