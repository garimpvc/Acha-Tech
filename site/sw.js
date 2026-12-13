
// Guarda a estrutura visual do painel para abrir mais rápido.
// Os dados do painel continuam sendo buscados diretamente da rede.

const CACHE = 'garimpeipravc-v1';

const SHELL = [
  './',
  'index.html',
  'styles.css',
  'app.js',
  'manifest.webmanifest',
  'icons/icon.svg',
  'icons/icon-192.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);

  // Só trata requisições GET do próprio site.
  if (e.request.method !== 'GET' || url.origin !== location.origin) {
    return;
  }

  // Nunca guarda os dados criptografados no cache.
  if (url.pathname.endsWith('data.enc.json')) {
    return;
  }

  // Tenta buscar a versão atualizada na rede.
  // Se estiver sem internet, utiliza o cache como reserva.
  e.respondWith(
    fetch(e.request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();

          caches.open(CACHE)
            .then((cache) => cache.put(e.request, copy));
        }

        return response;
      })
      .catch(() => caches.match(e.request))
  );
});
