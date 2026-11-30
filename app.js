import { filterImage } from './render.js';
import { fitWithin, hasPerson, createLatestGuard, outputName, runBatch, concurrencyFor, progressText, etaSeconds } from './util.js';
import { downloadDepth, createDepthRunner } from './depth.js';
import { buildZip } from './zip.js';

const PREVIEW_MAX = 1600;
const EXPORT_MAX = 4096; // 超過就先縮小，避免手機記憶體不足
const $ = (id) => document.getElementById(id);
const view = $('view');
const ctx = view.getContext('2d');
const guard = createLatestGuard();

let photo = null; // { bitmap, preview, mask, size, notes, filtered }
let batch = []; // 目前選取的檔案
let segmenterPromise = null;
let queued = false;
let depthRunner = null; // 夜景模式開啟後才有

const say = (text) => { $('status').textContent = text; };
// 讓瀏覽器先把狀態文字畫出來再做重運算
// 不用 requestAnimationFrame：頁面在背景時它不會觸發，處理會卡住
const nextPaint = () => new Promise((r) => setTimeout(r, 30));

const params = () => ({
  strength: $('strength').value / 100,
  subject: $('subject').value / 100,
  background: $('background').value / 100,
  smooth: $('smooth').value / 100,
  warmth: $('warmth').value / 100,
  style: $('style').value,
});

function draw(bitmap, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const c = canvas.getContext('2d', { willReadFrequently: true });
  c.fillStyle = '#fff'; // 透明 PNG 鋪白底
  c.fillRect(0, 0, width, height);
  c.drawImage(bitmap, 0, 0, width, height);
  return c.getImageData(0, 0, width, height);
}

const filtered = (image, mask, depth) => filterImage(image, mask, params(), depth);
const night = () => $('night').checked;
const mobile = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);

function render() {
  if (queued) return;
  queued = true;
  setTimeout(() => {
    queued = false;
    if (!photo) return;
    photo.filtered = filtered(photo.preview, photo.mask, night() ? photo.depth : null);
    ctx.putImageData(photo.filtered, 0, 0);
  }, 16);
}

async function segment(image) {
  if (!segmenterPromise) {
    segmenterPromise = import('./segment.js').then((m) => m.loadSegmenter());
    segmenterPromise.catch(() => { segmenterPromise = null; });
  }
  const run = await segmenterPromise;
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  canvas.getContext('2d').putImageData(image, 0, 0);
  return run(canvas);
}

// 解碼、縮圖、分割；打不開時丟出例外
async function prepare(file) {
  let bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const size = fitWithin(bitmap.width, bitmap.height, EXPORT_MAX);
    if (size.scaled) {
      // 只保留輸出會用到的大小，超大照片的原始解碼立刻釋放
      const reduced = await createImageBitmap(bitmap, { resizeWidth: size.width, resizeHeight: size.height, resizeQuality: 'high' });
      bitmap.close();
      bitmap = reduced;
    }
    const small = fitWithin(bitmap.width, bitmap.height, PREVIEW_MAX);
    const preview = draw(bitmap, small.width, small.height);
    await nextPaint();

    let mask = null;
    const notes = [];
    try {
      const result = await segment(preview);
      if (hasPerson(result.mask)) mask = result;
      else notes.push('沒有偵測到人物，只做整體調色');
    } catch (error) {
      console.error(error);
      notes.push('人像分離無法載入，只做整體調色');
    }
    if (size.scaled) notes.push('照片較大，最大輸出長邊 4096');
    return { bitmap, preview, mask, notes, depth: null, filtered: null };
  } catch (error) {
    bitmap.close();
    throw error;
  }
}

// 夜景模式需要深度圖，每張照片算一次
async function ensureDepth(item) {
  if (item.depth) return;
  depthRunner ||= createDepthRunner();
  item.depth = await depthRunner.run(item.preview);
}

// 載入中不能存檔：換照片會關掉存檔正在用的 bitmap
async function open(files) {
  const isLatest = guard();
  $('save').disabled = $('saveAll').disabled = true;
  try {
    await load(files, isLatest);
  } finally {
    if (isLatest()) $('save').disabled = $('saveAll').disabled = false;
  }
}

// 預覽第一張打得開的照片
async function load(files, isLatest) {
  say('處理中…');
  for (const file of files) {
    let next;
    try {
      next = await prepare(file);
    } catch (error) {
      console.error(error);
      if (!isLatest()) return;
      continue;
    }
    if (night() && isLatest()) {
      say('估算遠近中…');
      await ensureDepth(next);
    }
    if (!isLatest()) return next.bitmap.close();
    photo?.bitmap.close();
    photo = next;
    batch = files;
    view.width = next.preview.width;
    view.height = next.preview.height;
    $('controls').hidden = false;
    $('saveAll').hidden = files.length < 2;
    $('saveAll').textContent = `全部存檔（${files.length} 張，ZIP）`;
    say([files.length > 1 ? `已選 ${files.length} 張，設定會套用到全部` : '', ...next.notes].filter(Boolean).join('；'));
    render();
    return;
  }
  if (isLatest()) say('這個檔案打不開或太大，請改用較小的 JPG 或 PNG');
}

// 背景執行緒池：每個執行緒一次處理一張
function createPool(size) {
  const workers = Array.from({ length: size }, () => new Worker('worker.js', { type: 'module' }));
  const idle = [...workers], waiting = [];
  const take = () => (idle.length ? Promise.resolve(idle.pop()) : new Promise((r) => waiting.push(r)));
  const give = (worker) => (waiting.length ? waiting.shift()(worker) : idle.push(worker));
  return {
    async run(message, transfer) {
      const worker = await take();
      try {
        return await new Promise((resolve, reject) => {
          worker.onmessage = ({ data }) => (data.blob ? resolve(data.blob) : reject(new Error(data.error)));
          worker.onerror = (e) => reject(new Error(e.message));
          worker.postMessage(message, transfer);
        });
      } finally {
        give(worker);
      }
    },
    close: () => workers.forEach((w) => w.terminate()),
  };
}

// 依「輸出大小」選項取出要處理的像素
function exportImage(bitmap) {
  const { width, height } = fitWithin(bitmap.width, bitmap.height, Number($('size').value));
  return draw(bitmap, width, height);
}

const encode = (pool, image, mask, depth) => pool.run({ image, mask, depth: night() ? depth : null, params: params() }, [image.data.buffer]);

function download(blob, name) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

const stamp = () => {
  const t = new Date();
  const p = (v) => String(v).padStart(2, '0');
  return `${t.getFullYear()}${p(t.getMonth() + 1)}${p(t.getDate())}-${p(t.getHours())}${p(t.getMinutes())}${p(t.getSeconds())}`;
};

// 存檔中不能換照片、改設定
function lock(on) {
  for (const id of ['pick', 'save', 'saveAll', 'size', 'night', 'style', 'strength', 'subject', 'background', 'smooth', 'warmth']) $(id).disabled = on;
}

async function save() {
  if (!photo) return;
  lock(true);
  say('處理中…');
  await nextPaint();
  const pool = createPool(1);
  try {
    const name = `flash-${stamp()}.jpg`;
    if (night()) await ensureDepth(photo);
    download(await encode(pool, exportImage(photo.bitmap), photo.mask, photo.depth), name);
    say(`已存到「下載」：${name}`);
  } catch (error) {
    console.error(error);
    say('存檔失敗，照片可能太大');
  } finally {
    pool.close();
    lock(false);
  }
}

// 批次：辨識在主執行緒逐張做，濾鏡分給背景執行緒同時算，最後打包成一個 ZIP
async function saveAll() {
  const files = batch;
  let stop = false;
  const used = new Set();
  const results = new Array(files.length);
  let finished = 0;
  const begin = performance.now();
  const report = (note = '') => {
    const left = etaSeconds(finished, files.length, performance.now() - begin);
    $('bar').value = finished / files.length;
    say(`已完成 ${finished}／${files.length} 張${left === null ? '' : `，預估剩 ${left} 秒`}${note}`);
  };
  lock(true);
  $('bar').hidden = false;
  report();
  $('stop').hidden = false;
  $('stop').onclick = () => { stop = true; report('　處理完進行中的就停止'); };
  const concurrency = concurrencyFor({ cores: navigator.hardwareConcurrency, memory: navigator.deviceMemory, mobile });
  const pool = createPool(concurrency);
  try {
    const result = await runBatch(files.map((file, index) => ({ file, index })), async ({ file, index }) => {
      const name = outputName(file.name, used);
      await nextPaint();
      const item = await prepare(file);
      let image;
      try {
        if (night()) await ensureDepth(item);
        image = exportImage(item.bitmap);
      } finally {
        item.bitmap.close();
      }
      results[index] = { name, blob: await encode(pool, image, item.mask, item.depth) };
    }, {
      concurrency,
      shouldStop: () => stop,
      onDone: (n) => { finished = n; report(stop ? '　處理完進行中的就停止' : ''); },
    });
    const done = results.filter(Boolean);
    const parts = [result.stopped ? '已停止' : '完成'];
    if (done.length) {
      say('打包中…');
      const zipName = `flash-${stamp()}.zip`;
      download(await buildZip(done), zipName);
      parts[0] += `：${done.length} 張打包成 ${zipName}，在「下載」`;
    }
    if (result.failed.length) parts.push(`失敗 ${result.failed.length} 張：${result.failed.map((f) => f.file.name).join('、')}`);
    say(parts.join('；'));
  } catch (error) {
    console.error(error);
    say('打包失敗，請分批處理');
  } finally {
    pool.close();
    $('stop').hidden = true;
    $('bar').hidden = true;
    lock(false);
  }
}

$('pick').addEventListener('change', (e) => {
  const files = [...e.target.files];
  e.target.value = ''; // 允許再選同一張
  if (files.length) open(files);
});
for (const id of ['strength', 'subject', 'background', 'smooth', 'warmth']) $(id).addEventListener('input', render);
$('style').addEventListener('change', render);
$('save').addEventListener('click', save);
$('saveAll').addEventListener('click', saveAll);
$('strength').addEventListener('input', () => { $('strengthValue').textContent = $('strength').value; });

view.addEventListener('pointerdown', () => photo && ctx.putImageData(photo.preview, 0, 0));
for (const type of ['pointerup', 'pointercancel', 'pointerleave'])
  view.addEventListener(type, () => photo?.filtered && ctx.putImageData(photo.filtered, 0, 0));
view.addEventListener('contextmenu', (e) => e.preventDefault());

// 夜景模式：手機太慢，只在電腦顯示
$('nightRow').hidden = mobile;
let previousStrength = null;
$('night').addEventListener('change', async () => {
  const on = night();
  if (!on) {
    $('style').disabled = false;
    if (previousStrength !== null) setStrength(previousStrength);
    return render();
  }
  lock(true);
  try {
    $('installBar').hidden = false;
    await downloadDepth((loaded, total) => {
      $('installBar').value = loaded / total;
      $('install').textContent = `夜景模型${progressText(loaded, total)}`;
    });
    $('install').textContent = '夜景模型已就緒';
    $('installBar').hidden = true;
    if (photo) {
      say('估算遠近中…');
      await ensureDepth(photo);
      say('');
    }
    previousStrength = $('strength').value;
    setStrength(70); // 20 在夜景上太淡
    render();
  } catch (error) {
    console.error(error);
    $('night').checked = false;
    $('installBar').hidden = true;
    $('install').textContent = '夜景模型下載或啟動失敗，請連網路後再試';
  } finally {
    lock(false);
    $('style').disabled = night(); // 夜景模式有自己的打光
  }
});

function setStrength(value) {
  $('strength').value = value;
  $('strengthValue').textContent = value;
}

// 首次安裝與改版時的下載進度（由 service worker 回報）
function watchInstall(registration) {
  const track = (worker) => {
    if (!worker) return;
    worker.addEventListener('statechange', () => {
      if (worker.state === 'activated' && !$('installBar').hidden) {
        $('installBar').hidden = true;
        $('install').textContent = '下載完成，可離線使用';
      }
      if (worker.state === 'redundant' && !$('installBar').hidden) {
        $('installBar').hidden = true;
        $('install').textContent = '下載沒完成，請連網路後重新整理';
      }
    });
  };
  track(registration.installing);
  registration.addEventListener('updatefound', () => track(registration.installing));
}

navigator.serviceWorker?.addEventListener('message', ({ data }) => {
  if (data?.type !== 'install-progress') return;
  $('installBar').hidden = false;
  $('installBar').value = Math.min(1, data.loaded / data.total);
  $('install').textContent = progressText(data.loaded, data.total);
});
navigator.serviceWorker?.startMessages();

// 離線使用
navigator.serviceWorker?.register('sw.js').then(watchInstall).catch((error) => console.error(error));
