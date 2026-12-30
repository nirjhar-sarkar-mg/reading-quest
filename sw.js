/* Offline support: always try the network first so updates arrive by themselves, fall back to the saved copy. */
const CACHE = "reading-quest";
const CORE = ["./","index.html","app.js","styles.css","config.json","manifest.webmanifest",
  "icons/icon-180.png","icons/icon-192.png","icons/icon-512.png",
  "fonts/lexend-latin-400-normal.woff2","fonts/lexend-latin-500-normal.woff2","fonts/lexend-latin-600-normal.woff2",
  "fonts/nunito-sans-latin-400-normal.woff2","fonts/nunito-sans-latin-400-italic.woff2","fonts/nunito-sans-latin-700-normal.woff2"];
self.addEventListener("install", e=>{ e.waitUntil(caches.open(CACHE).then(c=>c.addAll(CORE.map(u=>new Request(u,{cache:"no-cache"})))).then(()=>self.skipWaiting())); });
self.addEventListener("activate", e=>e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", e=>{
  const u = new URL(e.request.url);
  if(e.request.method!=="GET" || u.origin!==location.origin) return;   /* progress sync is never cached */
  e.respondWith((async()=>{
    const cache = await caches.open(CACHE);
    const key = u.origin+u.pathname;
    const saved = await cache.match(key);
    const net = fetch(key,{cache:"no-cache"}).then(async r=>{ if(r.ok) await cache.put(key, r.clone()); return r; });
    if(!saved) return net;
    net.catch(()=>{});
    const slow = new Promise(res=>setTimeout(()=>res(saved.clone()),4000));
    try{ const r = await Promise.race([net,slow]); return r.ok ? r : saved; }catch(_){ return saved; }
  })());
});
