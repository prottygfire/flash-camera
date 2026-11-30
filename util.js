export function fitWithin(w, h, max) {
  const s = Math.min(1, max / Math.max(w, h));
  return { width: Math.round(w * s), height: Math.round(h * s), scaled: s < 1 };
}

export function hasPerson(mask) {
  let n = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i] > 0.5) n++;
  return n >= mask.length * 0.02;
}

export function createLatestGuard() {
  let latest = 0;
  return () => {
    const ticket = ++latest;
    return () => ticket === latest;
  };
}

// 分割模型是為自拍做的，遠處的小人物要切塊放大才抓得到：整張＋6 塊重疊區域
export function tileRects(w, h) {
  const wide = w >= h;
  const cols = wide ? 3 : 2, rows = wide ? 2 : 3;
  const width = Math.round(w * (wide ? 0.45 : 0.62)), height = Math.round(h * (wide ? 0.62 : 0.45));
  const rects = [{ x: 0, y: 0, width: w, height: h }];
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++)
      rects.push({ x: Math.round((i * (w - width)) / (cols - 1)), y: Math.round((j * (h - height)) / (rows - 1)), width, height });
  return rects;
}

// 整張辨識到的臉夠大（≥1%）代表近拍，不必切塊；切了反而把背景誤認成人
export function needsTiles(faceSkin) {
  let n = 0;
  for (let i = 0; i < faceSkin.length; i++) if (faceSkin[i] > 0.5) n++;
  return n < faceSkin.length * 0.01;
}

// 把一塊的辨識結果貼回整張，重疊處取最大值
export function mergeMax(target, targetWidth, rect, source, sw, sh) {
  for (let v = 0; v < rect.height; v++) {
    const row = Math.min(sh - 1, ((v * sh) / rect.height) | 0) * sw;
    const base = (rect.y + v) * targetWidth + rect.x;
    for (let u = 0; u < rect.width; u++) {
      const value = source[row + Math.min(sw - 1, ((u * sw) / rect.width) | 0)];
      if (value > target[base + u]) target[base + u] = value;
    }
  }
}

// 批次輸出檔名：原檔名-flash.jpg；used 記錄本批已用過的名稱
export function outputName(original, used) {
  const stem = original.replace(/\.[^.]*$/, '') || 'photo';
  let name = `${stem}-flash.jpg`;
  for (let i = 2; used.has(name.toLowerCase()); i++) name = `${stem}-flash-${i}.jpg`;
  used.add(name.toLowerCase());
  return name;
}

// 同時處理張數：一張全尺寸約吃數百 MB，手機與低記憶體裝置只做一張
export function concurrencyFor({ cores, memory, mobile }) {
  if (mobile || !cores || (memory !== undefined && memory < 8)) return 1;
  return Math.max(1, Math.min(3, Math.floor(cores / 2)));
}

export function progressText(loaded, total) {
  const done = Math.min(loaded, total);
  const mb = (v) => Math.round(v / 1048576);
  return `下載中 ${mb(done)}／${mb(total)} MB（${Math.round((100 * done) / total)}%）`;
}

// 依目前平均速度估剩餘秒數；還沒有完成任何一張時回傳 null
export function etaSeconds(done, total, elapsedMs) {
  return done ? Math.round(((elapsedMs / done) * (total - done)) / 1000) : null;
}

export async function runBatch(items, process, { onProgress = () => {}, onDone = () => {}, shouldStop = () => false, concurrency = 1 } = {}) {
  const result = { done: 0, failed: [], stopped: false };
  let next = 0, finished = 0;
  const lane = async () => {
    while (next < items.length) {
      if (shouldStop()) {
        result.stopped = true;
        return;
      }
      const item = items[next++];
      onProgress(next, items.length);
      try {
        await process(item);
        result.done++;
      } catch {
        result.failed.push(item);
      }
      onDone(++finished, items.length);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, lane));
  return result;
}
