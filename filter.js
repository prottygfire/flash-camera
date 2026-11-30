// 純像素處理，不碰 DOM。係數依公開的閃光燈濾鏡前後對照量測（2026-11-30）：
// 人物提亮、暗部抬升、去黃變白皙；背景亮度大致不動；沒有暗角與顆粒。
export const DEFAULTS = { strength: 1, subject: 0.5, background: 0, smooth: 0.5, warmth: 0 };

const radiusFor = (w, h, ratio) => Math.max(1, Math.round(Math.max(w, h) * ratio));
const luma = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

// 可分離滑動視窗模糊，耗時與半徑無關；邊緣以邊界像素延伸
function boxBlur(src, w, h, r) {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const inv = 1 / (2 * r + 1);
  // 橫向
  for (let y = 0; y < h; y++) {
    const base = y * w;
    let sum = src[base] * r;
    for (let i = 0; i <= r; i++) sum += src[base + Math.min(w - 1, i)];
    for (let x = 0; x < w; x++) {
      tmp[base + x] = sum * inv;
      const add = x + r + 1, sub = x - r;
      sum += src[base + (add < w ? add : w - 1)] - src[base + (sub > 0 ? sub : 0)];
    }
  }
  // 縱向：一次處理一整列，記憶體走訪連續
  const sums = new Float64Array(w);
  for (let i = -r; i <= r; i++) {
    const row = Math.min(h - 1, Math.max(0, i)) * w;
    for (let x = 0; x < w; x++) sums[x] += tmp[row + x];
  }
  for (let y = 0; y < h; y++) {
    const add = Math.min(h - 1, y + r + 1) * w, sub = Math.max(0, y - r) * w;
    for (let x = 0; x < w; x++) {
      out[y * w + x] = sums[x] * inv;
      sums[x] += tmp[add + x] - tmp[sub + x];
    }
  }
  return out;
}

export function resizeMask(mask, mw, mh, w, h) {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = Math.min(mh - 1, Math.max(0, ((y + 0.5) * mh) / h - 0.5));
    const y0 = fy | 0, y1 = Math.min(mh - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(mw - 1, Math.max(0, ((x + 0.5) * mw) / w - 0.5));
      const x0 = fx | 0, x1 = Math.min(mw - 1, x0 + 1), tx = fx - x0;
      const top = mask[y0 * mw + x0] * (1 - tx) + mask[y0 * mw + x1] * tx;
      const bottom = mask[y1 * mw + x0] * (1 - tx) + mask[y1 * mw + x1] * tx;
      // 模型的遮罩偏胖：把轉換帶移到 0.45～0.9，亮背景才不會在輪廓外跟著提亮成白邊
      const t = clamp01((top * (1 - ty) + bottom * ty - 0.45) / 0.45);
      out[y * w + x] = t * t * (3 - 2 * t);
    }
  }
  const soft = boxBlur(out, w, h, radiusFor(w, h, 0.004));
  for (let i = 0; i < soft.length; i++) soft[i] = clamp01(soft[i]);
  return soft;
}

const isSkin = (r, g, b) => {
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  return cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173;
};

// 膚色偏黃的程度決定去黃量：目標紅藍比 1.30，只往冷調修，最多修到 0.55。
// 增益整體再正規化，讓去黃不改變膚色亮度（亮度由明暗曲線決定）
function whiteBalance(data, mask) {
  let r = 0, g = 0, b = 0;
  for (let p = 0; p < mask.length; p++) {
    const i = p * 4;
    if (mask[p] > 0.5 && isSkin(data[i], data[i + 1], data[i + 2])) { r += data[i]; g += data[i + 1]; b += data[i + 2]; }
  }
  if (!r || !b) return [1, 1, 1];
  const c = Math.min(1, Math.max(0.55, Math.pow((1.3 * b) / r, 0.85)));
  const gains = [Math.pow(c, 0.6), Math.pow(c, 0.35), 1];
  const keep = luma(r, g, b) / luma(r * gains[0], g * gains[1], b * gains[2]);
  return gains.map((k) => k * keep);
}

export function applyFilter(src, mask, params) {
  const { data, width: w, height: h } = src;
  const { strength, subject, background, smooth, warmth } = params;
  const out = new Uint8ClampedArray(data);
  for (let i = 3; i < out.length; i += 4) out[i] = 255;
  if (strength <= 0) return out;

  const n = w * h;
  const ch = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];

  // 1–3：閃光明暗、去黃、色溫。明暗曲線先查表（mask 分 256 級 × 色階 256），避免逐像素 pow
  const curve = new Float32Array(256 * 256);
  for (let level = 0; level < (mask ? 256 : 1); level++) {
    const m = level / 255;
    const gain = mask ? 1 + 0.75 * subject * m : 1.15;
    const lift = mask ? 0.07 * subject * m : 0;
    for (let v = 0; v < 256; v++) {
      let t = lift + (1 - lift) * (1 - Math.pow(1 - v / 255, gain));
      if (mask) {
        t -= 0.25 * Math.max(0, t - 0.5) * (1 - m); // 背景亮部略壓
        t *= 1 - 0.5 * background * (1 - m);
      }
      curve[level * 256 + v] = t;
    }
  }
  const [red, green, blue] = ch;
  const [coolR, coolG, coolB] = mask ? whiteBalance(data, mask) : [1, 1, 1];
  const warmR = 1 + 0.08 * warmth, warmB = 1 - 0.08 * warmth;
  for (let p = 0; p < n; p++) {
    const m = mask ? mask[p] : 0;
    const row = Math.round(m * 255) * 256;
    const weight = 0.1 + 0.9 * m; // 去黃以人物為主
    red[p] = clamp01(curve[row + data[p * 4]] * (1 + (coolR - 1) * weight) * warmR);
    green[p] = clamp01(curve[row + data[p * 4 + 1]] * (1 + (coolG - 1) * weight));
    blue[p] = clamp01(curve[row + data[p * 4 + 2]] * (1 + (coolB - 1) * weight) * warmB);
  }

  // 4：只對人物的膚色區域柔膚，亮度差大（邊緣、五官）處保留
  if (mask && smooth > 0) {
    const r = radiusFor(w, h, 0.004);
    const blur = ch.map((c) => boxBlur(c, w, h, r));
    for (let p = 0; p < n; p++) {
      if (!mask[p] || !isSkin(data[p * 4], data[p * 4 + 1], data[p * 4 + 2])) continue;
      const diff = Math.abs(luma(ch[0][p], ch[1][p], ch[2][p]) - luma(blur[0][p], blur[1][p], blur[2][p]));
      const k = smooth * mask[p] * Math.max(0, 1 - diff / 0.12);
      for (let c = 0; c < 3; c++) ch[c][p] += (blur[c][p] - ch[c][p]) * k;
    }
  }

  // 5：高光柔暈（screen）
  const high = new Float32Array(n);
  for (let p = 0; p < n; p++) high[p] = Math.max(0, luma(ch[0][p], ch[1][p], ch[2][p]) - 0.75) * 4;
  const glow = boxBlur(high, w, h, radiusFor(w, h, 0.012));

  // 6：依強度與原圖混合
  for (let p = 0; p < n; p++) {
    const g = 0.1 * clamp01(glow[p]);
    for (let c = 0; c < 3; c++) {
      const v = (1 - (1 - ch[c][p]) * (1 - g)) * 255;
      const o = data[p * 4 + c];
      out[p * 4 + c] = o + (v - o) * strength;
    }
  }
  return out;
}
