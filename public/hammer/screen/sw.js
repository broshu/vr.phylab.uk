// vr.phylab.uk — Hammer throw, the big screen's offline store (a service worker for /hammer/screen/).
/* global self, caches, fetch */
// The big screen is often on a slow school network. After the page has been opened once, it opens from what this
// keeps on the computer:
// - the pictures, the 3D athlete and three.js (which change only with a new name) come straight from the store;
// - the page and its own code are fetched fresh when the network answers within 4 s (so changes show up), and
//   otherwise come from the store too, while the fresh copy is still saved for next time.
// The live link (/api/) never goes through here.
const STORE = "hammer-screen-v1";
const KEEP = [
  "/hammer/screen/", "/hammer-screen.js", "/hammer-scene.js", "/hammer-physics.js", "/hammer-net.js", "/hammer-athlete.js",
  "/vendor/three/three.min.js", "/vendor/three/addons.min.js", "/hammer/models/athlete.glb",
  ...["grass_top.jpg", "concrete_top.jpg", "concrete.jpg", "track.jpg", "stands.jpg", "crowd.jpg", "net.png", "ball.jpg", "grip.jpg", "wire.jpg"].map((f) => `/hammer/textures/screen/${f}`),
];
const FIXED = /^\/(vendor\/|hammer\/textures\/|hammer\/models\/)/;   // files that never change under the same name

self.addEventListener("install", (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(STORE).then((c) => Promise.allSettled(KEEP.map((u) => c.add(u)))));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("hammer-screen-") && k !== STORE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

async function fixed(req) {
  const hit = await caches.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) (await caches.open(STORE)).put(req, res.clone());
  return res;
}
async function fresh(req) {
  const c = await caches.open(STORE);
  const net = fetch(req).then((res) => { if (res.ok) c.put(req, res.clone()); return res; });
  const late = new Promise((r) => setTimeout(r, 4000));
  const first = await Promise.race([net.catch(() => null), late.then(() => null)]);
  if (first) return first;
  return (await c.match(req, { ignoreSearch: true })) || net;   // nothing stored yet: wait for the network after all
}
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || u.pathname.startsWith("/api/")) return;
  e.respondWith(FIXED.test(u.pathname) ? fixed(e.request) : fresh(e.request));
});
