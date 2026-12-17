import { resolve } from 'node:path';
import { loadConfig, loadEnv } from './config.ts';
import { runOnce } from './run.ts';
import { loadState, saveState } from './store.ts';
import { downloadImage, renderCard } from './card.ts';
import type { FetchLike } from './shopee.ts';

const env = loadEnv();
const config = loadConfig();
const dataPath = resolve(process.env.ACHA_DATA_PATH ?? (env.demo ? 'publish-demo/data.enc.json' : 'publish/data.enc.json'));

async function main() {
  let fetcher: FetchLike | undefined;
  if (env.demo) {
    const { createDemoFetch } = await import('./demo.ts');
    fetcher = createDemoFetch();
    env.shopeeAppId = 'demo'; env.shopeeSecret = 'demo'; env.telegramToken = 'demo';
  }
  const state = await runOnce({
    config, env, fetcher, loadState: (password, now, demo) => loadState(dataPath, password, now, demo),
    saveState: (next, password) => saveState(dataPath, next, password),
    renderPhoto: async (input, fetcher) => {
      const image = await downloadImage(input.image, fetcher);
      return image ? renderCard({ ...input, image }) : null;
    },
    sleep: env.demo ? async () => {} : undefined,
  });
  console.log(`Rodada concluída. Catálogo: ${state.catalog.products.length} · posts registrados: ${state.posts.length}`);
}
main().catch((e) => { console.error(`✖ ${(e as Error).message}`); process.exit(1); });
