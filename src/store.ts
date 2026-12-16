import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { open, seal, type Sealed } from './crypto.ts';
import type { State } from './types.ts';
import { emptyState, normalizeState, trim, log } from './state.ts';
export { emptyState, trim, log };

export async function loadState(path: string, password: string, now: Date, demo = false): Promise<State> {
  if (!existsSync(path)) return emptyState(now, demo);
  const sealed = JSON.parse(readFileSync(path, 'utf8')) as Sealed;
  return normalizeState(await open<State>(sealed, password), now, demo);
}
export async function saveState(path: string, state: State, password: string): Promise<void> {
  trim(state);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(await seal(state, password)));
}
