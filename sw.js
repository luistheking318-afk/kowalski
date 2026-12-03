// Service-Worker der Kowalski-Web-App: App-Hülle offline, ntfy nie zwischenspeichern, „Kowalski ruft an“ anzeigen.
const CACHE = "kowalski-webapp-v12";
const SHELL = ["./", "index.html", "style.css", "app.js", "manifest.webmanifest",
  "icon-192.png", "icon-512.png", "apple-touch-icon.png", "logo.svg"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("kowalski-webapp-") && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;   // ntfy.sh läuft immer direkt
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((m) => m || caches.match("./"))));
});

// Ziel-Adresse immer innerhalb dieser App halten (z. B. „./?call=1“). Pfade wie „/“ vom Dashboard → App-Start.
function target(u) {
  const scope = self.registration.scope;
  if (!u || u.startsWith("/") || /^[a-z]+:/i.test(u)) return scope;
  try { const t = new URL(u, scope); return t.href.startsWith(scope) ? t.href : scope; } catch (_) { return scope; }
}

self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || "Kowalski", {
    body: d.body || "", icon: "icon-192.png", badge: "icon-192.png", tag: d.tag || "kowalski",
    requireInteraction: d.tag === "kowalski-call", data: { url: target(d.url) },
  }).then(() => d.tag === "kowalski-test"
    // Test-Knopf „Alles prüfen“: der offenen App melden, dass die Mitteilung wirklich angekommen ist
    ? self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((cs) => cs.forEach((c) => c.postMessage({ pushTest: true })))
    : null));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || self.registration.scope;
  const isCall = url.includes("call=1");
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((cs) => {
    for (const c of cs) {
      if (c.url.startsWith(self.registration.scope) && "focus" in c) {
        if (isCall) c.postMessage({ call: true });
        return c.focus();
      }
    }
    return self.clients.openWindow(url);
  }));
});
