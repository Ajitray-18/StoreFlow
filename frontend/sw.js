/* Cache app shell only. Never cache account data, API responses or credentials. */
const CACHE="storeflow-shell-v3.1.0";
const ASSETS=["./","./index.html","./style.css","./domain.js","./operations.js","./advanced.js","./upgrade.js","./vendor/zxing-browser.min.js","./api-config.js","./script.js","./manifest.webmanifest","./icon-192.png","./icon-512.png"];
self.addEventListener("install",e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS)).then(()=>self.skipWaiting())));
self.addEventListener("activate",e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith("storeflow-shell-")&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener("fetch",e=>{if(e.request.method!=="GET")return;const u=new URL(e.request.url);if(u.origin!==self.location.origin||u.pathname.startsWith("/api/"))return;
if(!ASSETS.some(a=>new URL(a,self.registration.scope).pathname===u.pathname)&&e.request.mode!=="navigate")return;
e.respondWith(fetch(e.request).then(r=>{if(r.ok&&r.type==="basic"){const copy=r.clone();e.waitUntil(caches.open(CACHE).then(c=>c.put(e.request,copy)))}return r}).catch(async()=>await caches.match(e.request)||(e.request.mode==="navigate"?await caches.match("./index.html"):Response.error())))});
