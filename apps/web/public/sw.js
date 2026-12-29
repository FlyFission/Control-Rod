// Runs only in the installed app (src/lib/installed.ts). It keeps one page, offline.html, for when
// this Control Rod cannot be reached. Nothing else is cached: no app files, no answers, no work.
const CACHE = "control-rod-offline-1";
const OFFLINE = "/offline.html";

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.add(new Request(OFFLINE, { cache: "reload" }))));
});

self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(
    fetch(event.request)
      // A proxy such as Tailscale Serve answers 502 while Control Rod itself is stopped.
      .then((response) => (response.status === 502 ? caches.match(OFFLINE).then((page) => page ?? response) : response))
      .catch(() => caches.match(OFFLINE).then((page) => page ?? Response.error())),
  );
});
