import { applyFilter, resizeMask } from './filter.js';
import { fitWithin, hasPerson, createLatestGuard } from './util.js';

const PREVIEW_MAX = 1600;
const EXPORT_MAX = 4096;
const $ = (id) => document.getElementById(id);
const view = $('view');
const ctx = view.getContext('2d');
const guard = createLatestGuard();

let photo = null; // { bitmap, preview, mask, size, filtered }
let segmenterPromise = null;
let queued = false;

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

function filtered(image, mask) {
  const m = mask && resizeMask(mask.mask, mask.width, mask.height, image.width, image.height);
  return new ImageData(applyFilter(image, m, params()), image.width, image.height);
}

function render() {
  if (queued) return;
  queued = true;
  setTimeout(() => {
    queued = false;
    if (!photo) return;
    photo.filtered = filtered(photo.preview, photo.mask);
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

// 載入中不能存檔：換照片會關掉存檔正在用的 bitmap
async function open(file) {
  const isLatest = guard();
  $('save').disabled = true;
  try {
    await load(file, isLatest);
  } finally {
    if (isLatest()) $('save').disabled = false;
  }
}

async function load(file, isLatest) {
  say('處理中…');
  let bitmap, size;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    size = fitWithin(bitmap.width, bitmap.height, EXPORT_MAX);
    if (size.scaled) {
      // 只保留輸出會用到的大小，超大照片的原始解碼立刻釋放
      const reduced = await createImageBitmap(bitmap, { resizeWidth: size.width, resizeHeight: size.height, resizeQuality: 'high' });
      bitmap.close();
      bitmap = reduced;
    }
  } catch {
    bitmap?.close();
    if (isLatest()) say('這個檔案打不開或太大，請改用較小的 JPG 或 PNG');
    return;
  }
  if (!isLatest()) return bitmap.close();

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
  if (!isLatest()) return bitmap.close();
  if (size.scaled) notes.push('照片較大，輸出縮為長邊 4096');

  photo?.bitmap.close();
  photo = { bitmap, preview, mask, size, filtered: null };
  view.width = small.width;
  view.height = small.height;
  $('controls').hidden = false;
  say(notes.join('；'));
  render();
}

async function save() {
  if (!photo) return;
  const { bitmap, mask, size } = photo;
  const button = $('save');
  button.disabled = true;
  $('pick').disabled = true; // 存檔中不能換照片
  say('處理中…');
  await nextPaint();
  try {
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    canvas.getContext('2d').putImageData(filtered(draw(bitmap, size.width, size.height), mask), 0, 0);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
    if (!blob) throw new Error('toBlob failed');
    const t = new Date();
    const p = (v) => String(v).padStart(2, '0');
    const name = `flash-${t.getFullYear()}${p(t.getMonth() + 1)}${p(t.getDate())}-${p(t.getHours())}${p(t.getMinutes())}${p(t.getSeconds())}.jpg`;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    say(`已存到「下載」：${name}`);
  } catch (error) {
    console.error(error);
    say('存檔失敗，照片可能太大');
  } finally {
    button.disabled = false;
    $('pick').disabled = false;
  }
}

$('pick').addEventListener('change', (e) => {
  const file = e.target.files[0];
  e.target.value = ''; // 允許再選同一張
  if (file) open(file);
});
for (const id of ['strength', 'subject', 'background', 'smooth', 'warmth']) $(id).addEventListener('input', render);
$('save').addEventListener('click', save);

view.addEventListener('pointerdown', () => photo && ctx.putImageData(photo.preview, 0, 0));
for (const type of ['pointerup', 'pointercancel', 'pointerleave'])
  view.addEventListener(type, () => photo?.filtered && ctx.putImageData(photo.filtered, 0, 0));
view.addEventListener('contextmenu', (e) => e.preventDefault());

// 離線使用
navigator.serviceWorker?.register("sw.js").catch((error) => console.error(error));
