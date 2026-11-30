// 只快取本站程式檔；使用者照片不經過這裡。改任何檔案都要改 VERSION。
const VERSION = 'flash-7cdd1d3ca3';
const TOTAL_BYTES = 38845745; // 安裝進度用
const FILES = [
  './', 'index.html', 'style.css', 'app.js', 'filter.js', 'util.js', 'segment.js', 'render.js', 'worker.js', 'zip.js', 'relight.js', 'depth.js', 'depth.worker.js', 'fill.js',
  'manifest.json', 'icon-192.png', 'icon-512.png',
  'vendor/mediapipe/vision_bundle.mjs', 'vendor/mediapipe/selfie_multiclass_256x256.tflite',
  'vendor/mediapipe/wasm/vision_wasm_internal.js', 'vendor/mediapipe/wasm/vision_wasm_internal.wasm',
  'vendor/mediapipe/wasm/vision_wasm_nosimd_internal.js', 'vendor/mediapipe/wasm/vision_wasm_nosimd_internal.wasm',
];

async function report(loaded) {
  const pages = await self.clients.matchAll({ includeUncontrolled: true, type: 'window' });
  for (const page of pages) page.postMessage({ type: 'install-progress', loaded, total: TOTAL_BYTES });
}

// 逐檔下載，邊收邊回報位元組數
async function precache() {
  const cache = await caches.open(VERSION);
  let loaded = 0, last = 0;
  for (const file of FILES) {
    const response = await fetch(new Request(file, { cache: 'reload' }));
    if (!response.ok) throw new Error(`${file} ${response.status}`);
    const [count, store] = response.body.tee();
    const saving = cache.put(file, new Response(store, { status: response.status, headers: response.headers }));
    const reader = count.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      loaded += value.length;
      if (loaded - last > 500000) {
        last = loaded;
        await report(loaded);
      }
    }
    await saving;
  }
  await report(TOTAL_BYTES);
}

self.addEventListener('install', (e) => {
  e.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('flash-') && k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(caches.match(e.request, { cacheName: VERSION })
    .then((hit) => hit || caches.match(e.request, { cacheName: 'depth-v1' }))
    .then((hit) => hit || fetch(e.request)));
});
