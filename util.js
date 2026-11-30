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

// 批次輸出檔名：原檔名-flash.jpg；used 記錄本批已用過的名稱
export function outputName(original, used) {
  const stem = original.replace(/\.[^.]*$/, '') || 'photo';
  let name = `${stem}-flash.jpg`;
  for (let i = 2; used.has(name.toLowerCase()); i++) name = `${stem}-flash-${i}.jpg`;
  used.add(name.toLowerCase());
  return name;
}

export async function runBatch(items, process, { onProgress = () => {}, shouldStop = () => false } = {}) {
  const result = { done: 0, failed: [], stopped: false };
  for (let i = 0; i < items.length; i++) {
    if (shouldStop()) {
      result.stopped = true;
      break;
    }
    onProgress(i + 1, items.length);
    try {
      await process(items[i]);
      result.done++;
    } catch {
      result.failed.push(items[i]);
    }
  }
  return result;
}
