// An earlier version of the big screen kept its files on the computer with this service worker. This one only removes that.
/* global self, caches */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("hammer-screen-")).map((k) => caches.delete(k)))).then(() => self.registration.unregister())));
