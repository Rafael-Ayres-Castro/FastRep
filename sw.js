/* Service worker básico: guarda o app no aparelho para abrir offline.
   Ao alterar qualquer arquivo do app, aumente a VERSAO para forçar atualização. */
const VERSAO = 'fastrep-v44';

const ARQUIVOS = [
  './',
  './index.html',
  './style.css',
  './progressao.js',
  './app.js',
  './plano.js',
  './push.js',
  './manifest.json',
  './vendor/supabase.min.js',
  './icons/icon.svg',
  './icons/treino-a.svg',
  './icons/treino-b.svg',
  './icons/treino-c.svg',
  './icons/treino-d.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './fonts/space-grotesk-latin-400-normal.woff2',
  './fonts/space-grotesk-latin-500-normal.woff2',
  './fonts/space-grotesk-latin-700-normal.woff2',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(VERSAO).then((cache) => cache.addAll(ARQUIVOS.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((chaves) => Promise.all(chaves.filter((k) => k !== VERSAO).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);

  // O GitHub Pages permite cache HTTP de 10 min; no-cache sempre confere se há versão nova.
  // Só cuida de GETs do próprio app. Chamadas ao Supabase (outro domínio) passam direto.
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;

  // Abrir o app: tenta a rede (para pegar atualizações) e cai no cache se estiver offline.
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req.url, { cache: 'no-cache' })
        .then((res) => {
          // Uma resposta de erro nunca pode substituir o app guardado para uso offline.
          if (res.ok) {
            const copia = res.clone();
            caches.open(VERSAO).then((c) => c.put('./index.html', copia));
          }
          return res;
        })
        .catch(() => caches.match('./index.html'))
    );
    return;
  }

  // Demais arquivos: rede primeiro (pega código novo), cache se estiver offline.
  event.respondWith(
    fetch(req.url, { cache: 'no-cache' })
      .then((res) => {
        if (res.ok) {
          const copia = res.clone();
          caches.open(VERSAO).then((c) => c.put(req, copia));
        }
        return res;
      })
      .catch(() => caches.match(req))
  );
});

/* Aviso de fim do descanso, enviado pelo servidor (Edge Function descanso-push).
   Com o app aberto na tela, o próprio app já vibra e mostra o aviso: a notificação
   sai silenciosa e some na hora (o iOS exige mostrar uma a cada push). */
self.addEventListener('push', (event) => {
  let m = {};
  try { m = event.data ? event.data.json() : {}; } catch (_) { m = { titulo: event.data && event.data.text() }; }
  event.waitUntil((async () => {
    const janelas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const aberto = janelas.some((c) => c.visibilityState === 'visible' && c.focused);
    const tag = m.tag || 'descanso';
    await self.registration.showNotification(m.titulo || 'Descanso acabou', {
      body: m.corpo || '',
      tag,
      renotify: !aberto,
      silent: aberto,
      icon: './icons/icon-192.png',
      badge: './icons/icon-192.png',
      data: { url: m.url || './' },
    });
    if (aberto) (await self.registration.getNotifications({ tag })).forEach((n) => n.close());
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const destino = new URL((event.notification.data && event.notification.data.url) || './', self.registration.scope).href;
  event.waitUntil((async () => {
    const janelas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const app = janelas.find((c) => c.url.startsWith(self.registration.scope));
    if (app) return app.focus();
    return self.clients.openWindow(destino);
  })());
});
