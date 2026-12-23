export interface ShopeeFeedSnapshot<Cache, Checkpoint> {
  cache: Cache;
  checkpoint: Checkpoint;
  savedAt: string;
}

export interface ShopeeFeedState<Cache, Checkpoint> {
  shopeeFeed?: ShopeeFeedSnapshot<Cache, Checkpoint> | null;
}

/**
 * Builds and persists cache + checkpoint as one state snapshot.
 * The injected writer must serialize/encrypt the whole state in one save.
 * The input state is never mutated; a failed write leaves the caller's state intact.
 */
export async function persistShopeeFeedSnapshot<
  State extends ShopeeFeedState<Cache, Checkpoint>,
  Cache,
  Checkpoint,
>(
  state: State,
  cache: Cache,
  checkpoint: Checkpoint,
  savedAt: string,
  saveWholeState: (nextState: State) => Promise<void>,
): Promise<State> {
  if (!Number.isFinite(Date.parse(savedAt))) {
    throw new Error('Invalid Shopee feed snapshot timestamp');
  }

  const nextState = structuredClone({
    ...state,
    shopeeFeed: { cache, checkpoint, savedAt },
  }) as State;

  await saveWholeState(nextState);
  return nextState;
}
