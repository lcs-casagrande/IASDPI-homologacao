
const cacheName = 'bandeira-' + "7b69a58039e523c5";
const urls = ["./assets/font-1-CwuXbfVR.woff2","./assets/font-11-DO1Apj_S.woff2","./assets/font-12-Dx4kXJAl.woff2","./assets/font-2-v1xN8_Wq.woff2","./assets/font-4-DGNyg4u8.woff2","./assets/font-5-BKzMuPgK.woff2","./assets/index-BQ0VgSrD.css","./assets/index-DmE0xKFO.js","./flags/ar.svg","./flags/associacao-geral.svg","./flags/associacao.svg","./flags/aventureiros.webp","./flags/bo.svg","./flags/br.svg","./flags/cl.svg","./flags/clube.svg","./flags/co.svg","./flags/desbravadores.webp","./flags/distrito.svg","./flags/divisao.svg","./flags/ec.svg","./flags/gy.svg","./flags/igreja.svg","./flags/jovem.webp","./flags/missao.svg","./flags/mun-2611606.svg","./flags/mun-2927408.svg","./flags/mun-3106200.svg","./flags/mun-3304557.svg","./flags/mun-3550308.svg","./flags/mun-4106902.svg","./flags/pe.svg","./flags/py.svg","./flags/regiao.svg","./flags/sr.svg","./flags/uf-ac.svg","./flags/uf-al.svg","./flags/uf-am.svg","./flags/uf-ap.svg","./flags/uf-ba.svg","./flags/uf-ce.svg","./flags/uf-df.svg","./flags/uf-es.svg","./flags/uf-go.svg","./flags/uf-ma.svg","./flags/uf-mg.svg","./flags/uf-ms.svg","./flags/uf-mt.svg","./flags/uf-pa.svg","./flags/uf-pb.svg","./flags/uf-pe.svg","./flags/uf-pi.svg","./flags/uf-pr.svg","./flags/uf-rj.svg","./flags/uf-rn.svg","./flags/uf-ro.svg","./flags/uf-rr.svg","./flags/uf-rs.svg","./flags/uf-sc.svg","./flags/uf-se.svg","./flags/uf-sp.svg","./flags/uf-to.svg","./flags/uniao.svg","./flags/uy.svg","./flags/ve.svg","./icon-192.png","./icon-512.png","./icon.svg","./index.html","./manifest.webmanifest","./media/campori.webp","./precedencia.html"];
self.addEventListener('install', event => event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(urls)).then(() => self.skipWaiting())));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim().then(() => caches.keys()).then(keys => Promise.all(keys.filter(key => key.startsWith('bandeira-') && key !== cacheName).map(key => caches.delete(key))))));
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || !event.request.url.startsWith(self.registration.scope)) return;
  event.respondWith(caches.open(cacheName).then(async cache => {
    const root = new URL(self.registration.scope).pathname;
    const path = new URL(event.request.url).pathname;
    if (event.request.mode === 'navigate' && (path === root || path === root + 'index.html')) {
      return (await cache.match('./index.html')) || fetch(event.request);
    }
    return (await cache.match(event.request.url, { ignoreVary: true })) || fetch(event.request);
  }));
});
