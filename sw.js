// Kraftbuch Service Worker – macht die App offline startfähig
const V = 'kraftbuch-v3';
const CORE = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png', './icon-maskable-512.png', './apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(V).then(c => c.addAll(CORE.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k !== V && k !== 'kraftbuch-fonts').map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.hostname === 'api.github.com') return; // Sync-Anfragen nie cachen

  // Schriften: aus dem Cache, im Hintergrund auffrischen
  if (u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com') {
    e.respondWith(caches.open('kraftbuch-fonts').then(async c => {
      const hit = await c.match(req);
      const net = fetch(req).then(r => { if (r.ok || r.type === 'opaque') c.put(req, r.clone()); return r; }).catch(() => hit);
      return hit || net;
    }));
    return;
  }
  if (u.origin !== self.location.origin) return;

  // App selbst: sofort aus dem Cache starten, neue Version im Hintergrund holen
  const key = req.mode === 'navigate' ? './index.html' : req;
  e.respondWith(caches.open(V).then(async c => {
    const hit = await c.match(key, { ignoreSearch: true });
    const net = fetch(req).then(r => { if (r.ok) c.put(key, r.clone()); return r; }).catch(() => hit);
    if (hit) { e.waitUntil(net.then(() => {}, () => {})); return hit; }
    return net;
  }));
});

// Pausentimer in der Benachrichtigungsleiste. Läuft hier, weil Android die App-Seite im Hintergrund früher anhält.
let run = 0;
const TAG = 'pause', wait = ms => new Promise(r => setTimeout(r, ms));
const mmss = s => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
const clear = async () => { for (const n of await self.registration.getNotifications({ tag: TAG })) n.close(); };
const pages = () => self.clients.matchAll({ type: 'window', includeUncontrolled: true });

async function pause(d, my) {
  const base = { tag: TAG, icon: 'icon-192.png', data: { t: 'pause' } };
  const bis = new Date(d.end).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  for (;;) {
    const left = d.end - Date.now();
    if (my !== run) return;
    if (left <= 0) break;
    // Die Endzeit steht immer dabei: Sie stimmt auch, falls Android das Herunterzählen anhält
    await self.registration.showNotification('Pause ' + mmss(Math.ceil(left / 1000)) + ' · bis ' + bis, { ...base, body: d.lb, silent: true, requireInteraction: true, actions: [{ action: 'skip', title: 'Weiter' }] });
    if (my !== run) return clear();
    await wait(Math.min(left, (left % 1000) || 1000) + 15);
  }
  if ((await pages()).some(c => c.visibilityState === 'visible')) return clear(); // App ist offen und meldet sich selbst
  if (my !== run) return;
  await clear();
  const quiet = !d.vib && !d.sound;
  await self.registration.showNotification('Pause vorbei', { ...base, body: d.lb, renotify: true, requireInteraction: true, silent: quiet, ...(d.vib ? { vibrate: [350, 150, 350, 150, 350] } : {}) });
}

self.addEventListener('message', e => {
  const d = e.data || {};
  if (d.t === 'rest') { const my = ++run; e.waitUntil(pause(d, my).catch(() => {})); }
  else if (d.t === 'stop') { run++; e.waitUntil(clear()); }
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  if (e.action === 'skip') { run++; e.waitUntil(pages().then(l => l.forEach(c => c.postMessage({ t: 'skip' })))); return; }
  e.waitUntil(pages().then(l => l.length ? l[0].focus() : self.clients.openWindow('./')));
});
