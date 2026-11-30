// 只快取本站程式檔；使用者照片不經過這裡。改任何檔案都要改 VERSION。
const VERSION = 'flash-f942c9af49';
const FILES = [
  './', 'index.html', 'style.css', 'app.js', 'filter.js', 'util.js', 'segment.js', 'render.js', 'worker.js', 'zip.js',
  'manifest.json', 'icon-192.png', 'icon-512.png',
  'vendor/mediapipe/vision_bundle.mjs', 'vendor/mediapipe/selfie_multiclass_256x256.tflite',
  'vendor/mediapipe/wasm/vision_wasm_internal.js', 'vendor/mediapipe/wasm/vision_wasm_internal.wasm',
  'vendor/mediapipe/wasm/vision_wasm_nosimd_internal.js', 'vendor/mediapipe/wasm/vision_wasm_nosimd_internal.wasm',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION)
    .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('flash-') && k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(caches.match(e.request, { cacheName: VERSION }).then((hit) => hit || fetch(e.request)));
});
