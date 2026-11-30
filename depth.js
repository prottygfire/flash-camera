// 夜景模式的深度模型：開啟時才下載，存在獨立快取，改版不必重抓
export const DEPTH_CACHE = 'depth-v1';
export const DEPTH_FILES = [
  { path: 'vendor/depth/model_q4f16.onnx', bytes: 19126267 },
  { path: 'vendor/depth/ort-wasm-simd-threaded.wasm', bytes: 14848852 },
  { path: 'vendor/depth/ort.wasm.min.mjs', bytes: 53725 },
  { path: 'vendor/depth/ort-wasm-simd-threaded.mjs', bytes: 24738 },
];

export async function downloadDepth(onProgress) {
  const cache = await caches.open(DEPTH_CACHE);
  const total = DEPTH_FILES.reduce((sum, f) => sum + f.bytes, 0);
  let loaded = 0;
  for (const { path, bytes } of DEPTH_FILES) {
    if (await cache.match(path)) {
      loaded += bytes;
      continue;
    }
    const response = await fetch(path);
    if (!response.ok) throw new Error(`下載失敗 ${path}`);
    const reader = response.body.getReader();
    const chunks = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.length;
      onProgress(loaded, total);
    }
    const type = path.endsWith('.wasm') ? 'application/wasm' : path.endsWith('.mjs') ? 'text/javascript' : 'application/octet-stream';
    await cache.put(path, new Response(new Blob(chunks), { headers: { 'Content-Type': type } }));
  }
  onProgress(total, total);
}

// 深度推論放在背景執行緒，畫面不會卡住；請求依序處理
export function createDepthRunner() {
  const worker = new Worker('depth.worker.js', { type: 'module' });
  let queue = Promise.resolve();
  return {
    run(image) {
      const job = queue.then(() => new Promise((resolve, reject) => {
        worker.onmessage = ({ data }) => (data.depth ? resolve(data.depth) : reject(new Error(data.error)));
        worker.onerror = (e) => reject(new Error(e.message));
        worker.postMessage({ image });
      }));
      queue = job.catch(() => {});
      return job;
    },
  };
}
