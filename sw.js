const CACHE_NAME = "ovoijog-v1";
const DB_NAME = "ovoijog_offline_db";
const DB_STORE = "pending_complaints";
const APP_SHELL = [
  "/",
  "/index.html",
  "/admin.html",
  "/ovoijog_ui.html",
  "/manifest.json",
  "/supabase-client.js",
  "https://fonts.googleapis.com/css2?family=Hind+Siliguri:wght@400;500;600;700",
  "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.map((k) => (k !== CACHE_NAME ? caches.delete(k) : Promise.resolve())))).then(() => self.clients.claim())
  );
});

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(DB_STORE, { keyPath: "id", autoIncrement: true });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function readAllPending() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, "readonly");
    const req = tx.objectStore(DB_STORE).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

async function addPending(payload) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, "readwrite");
    tx.objectStore(DB_STORE).add({ ...payload, createdAt: new Date().toISOString() });
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

async function deletePending(id) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, "readwrite");
    tx.objectStore(DB_STORE).delete(id);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

async function broadcastPendingCount() {
  const pending = await readAllPending();
  const clients = await self.clients.matchAll({ includeUncontrolled: true, type: "window" });
  clients.forEach((client) => client.postMessage({ type: "PENDING_COUNT", count: pending.length }));
}

async function flushPendingQueue() {
  const pending = await readAllPending();
  if (!pending.length) {
    await broadcastPendingCount();
    return;
  }

  for (const item of pending) {
    try {
      const res = await fetch(item.url, item.options);
      if (res.ok) {
        await deletePending(item.id);
      }
    } catch (_) {
      break;
    }
  }
  await broadcastPendingCount();
}

self.addEventListener("message", (event) => {
  const msg = event.data || {};
  if (msg.type === "QUEUE_COMPLAINT") {
    event.waitUntil(
      addPending(msg.payload)
        .then(() => broadcastPendingCount())
        .then(() => event.source && event.source.postMessage({ type: "QUEUE_ACK" }))
    );
  }
  if (msg.type === "SYNC_PENDING") {
    event.waitUntil(flushPendingQueue());
  }
  if (msg.type === "GET_PENDING_COUNT") {
    event.waitUntil(broadcastPendingCount());
  }
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);

  if (url.pathname.includes("/rest/v1/") || url.pathname.includes("/storage/v1/")) {
    event.respondWith(fetch(req));
    return;
  }

  if (req.mode === "navigate" || req.destination === "document") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          flushPendingQueue();
          return res;
        })
        .catch(() => caches.match(req).then((cached) => cached || caches.match("/ovoijog_ui.html") || caches.match("/index.html")))
    );
    return;
  }

  if (url.host.includes("fonts.googleapis.com") || url.host.includes("cdn.jsdelivr.net")) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          return res;
        });
      })
    );
  }
});
