// 純像素處理，不碰 DOM。係數依使用者提供的「閃光燈 G7X2」強度 20／100 前後圖量測（2026-11-30）：
// 強度是閃光量（20 約等於原圖與 100 的 20% 混合）；100 會把暗部人物大幅補光、背光時壓低背景高光。
export const DEFAULTS = { strength: 0.2, subject: 0.5, background: 0, smooth: 0.5, warmth: 0 };

export const CAL = {
  skinTarget: 0.7, // 閃光後膚色底層亮度（0～1）
  clothShare: 0.35, // 衣服、頭髮拿到的曝光量（相對膚色）
  maxGamma: 4.5,
  skinRB: 1.35, // 去黃目標紅藍比
  highlight: 0.18, // 背景高光壓縮
  backHighlight: 0.6, // 背光時追加
  backLift: 0.4, // 背光時背景暗部抬升
};

const radiusFor = (w, h, ratio) => Math.max(1, Math.round(Math.max(w, h) * ratio));
const luma = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smoothstep = (v) => { const t = clamp01(v); return t * t * (3 - 2 * t); };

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

// 雙線性放大；欄位索引先查表
function upsample(src, sw, sh, w, h) {
  if (sw === w && sh === h) return src;
  const left = new Int32Array(w), right = new Int32Array(w), tx = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    const f = Math.min(sw - 1, Math.max(0, ((x + 0.5) * sw) / w - 0.5));
    left[x] = f | 0;
    right[x] = Math.min(sw - 1, left[x] + 1);
    tx[x] = f - left[x];
  }
  const out = new Float32Array(w * h);
  for (let y = 0, p = 0; y < h; y++) {
    const f = Math.min(sh - 1, Math.max(0, ((y + 0.5) * sh) / h - 0.5));
    const y0 = f | 0, ty = f - y0;
    const top = y0 * sw, bottom = Math.min(sh - 1, y0 + 1) * sw;
    for (let x = 0; x < w; x++, p++) {
      const a = src[top + left[x]], b = src[top + right[x]], c = src[bottom + left[x]], d = src[bottom + right[x]];
      const upper = a + (b - a) * tx[x];
      out[p] = upper + (c + (d - c) * tx[x] - upper) * ty;
    }
  }
  return out;
}

// 遮罩是平滑資料：最大在長邊 1024 做重映射與羽化，再放大到目標尺寸
function upscale(mask, mw, mh, w, h, map) {
  const shrink = Math.min(1, 1024 / Math.max(w, h));
  const sw = Math.round(w * shrink) || 1, sh = Math.round(h * shrink) || 1;
  const small = upsample(mask, mw, mh, sw, sh);
  const mapped = new Float32Array(sw * sh);
  for (let i = 0; i < mapped.length; i++) mapped[i] = map(small[i]);
  const soft = boxBlur(mapped, sw, sh, radiusFor(sw, sh, 0.004));
  for (let i = 0; i < soft.length; i++) soft[i] = clamp01(soft[i]);
  return upsample(soft, sw, sh, w, h);
}

// 模型的遮罩偏胖：把轉換帶移到 0.45～0.9，亮背景才不會在輪廓外跟著提亮成白邊
export const resizeMask = (mask, mw, mh, w, h) => upscale(mask, mw, mh, w, h, (v) => {
  const t = clamp01((v - 0.45) / 0.45);
  return t * t * (3 - 2 * t);
});

// 皮膚遮罩照模型原值放大
export const resizeSkin = (mask, mw, mh, w, h) => upscale(mask, mw, mh, w, h, clamp01);

// 保邊的底層亮度：曝光只調整底層，紋理按比例保留
function baseLuma(data, w, h) {
  const step = Math.max(1, Math.ceil(Math.max(w, h) / 600));
  const sw = Math.ceil(w / step), sh = Math.ceil(h / step);
  const y = new Float32Array(sw * sh), yy = new Float32Array(sw * sh);
  for (let j = 0; j < sh; j++)
    for (let i = 0; i < sw; i++) {
      const q = (Math.min(h - 1, j * step + (step >> 1)) * w + Math.min(w - 1, i * step + (step >> 1))) * 4;
      const v = luma(data[q], data[q + 1], data[q + 2]) / 255;
      y[j * sw + i] = v;
      yy[j * sw + i] = v * v;
    }
  const r = radiusFor(sw, sh, 0.02);
  const mean = boxBlur(y, sw, sh, r), sq = boxBlur(yy, sw, sh, r);
  const a = new Float32Array(sw * sh), b = new Float32Array(sw * sh);
  for (let i = 0; i < a.length; i++) {
    const v = Math.max(0, sq[i] - mean[i] * mean[i]);
    a[i] = v / (v + 0.005);
    b[i] = mean[i] * (1 - a[i]);
  }
  const ma = boxBlur(a, sw, sh, r), mb = boxBlur(b, sw, sh, r);
  const left = new Int32Array(w), right = new Int32Array(w), tx = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    const f = Math.min(sw - 1, Math.max(0, (x + 0.5) / step - 0.5));
    left[x] = f | 0;
    right[x] = Math.min(sw - 1, left[x] + 1);
    tx[x] = f - left[x];
  }
  const out = new Float32Array(w * h);
  for (let yPos = 0, p = 0; yPos < h; yPos++) {
    const fy = Math.min(sh - 1, Math.max(0, (yPos + 0.5) / step - 0.5));
    const y0 = fy | 0, ty = fy - y0;
    const top = y0 * sw, bottom = Math.min(sh - 1, y0 + 1) * sw;
    for (let x = 0; x < w; x++, p++) {
      const x0 = top + left[x], x1 = top + right[x], x2 = bottom + left[x], x3 = bottom + right[x], t = tx[x];
      const au = ma[x0] + (ma[x1] - ma[x0]) * t, bu = mb[x0] + (mb[x1] - mb[x0]) * t;
      const av = au + (ma[x2] + (ma[x3] - ma[x2]) * t - au) * ty;
      const bv = bu + (mb[x2] + (mb[x3] - mb[x2]) * t - bu) * ty;
      const v = av * ((0.299 * data[p * 4] + 0.587 * data[p * 4 + 1] + 0.114 * data[p * 4 + 2]) / 255) + bv;
      out[p] = v < 0 ? 0 : v > 1 ? 1 : v;
    }
  }
  return out;
}

// 人物範圍內的膚色權重（柔邊）
function skinMap(data, mask, w, h) {
  const hit = new Float32Array(w * h);
  for (let p = 0; p < hit.length; p++) {
    const i = p * 4;
    if (mask[p] > 0.5 && data[i] > 22 && isSkin(data[i], data[i + 1], data[i + 2])) hit[p] = 1;
  }
  return boxBlur(hit, w, h, radiusFor(w, h, 0.006));
}

// 模型偶爾把暗處的灰色背景認成皮膚：皮膚一定偏暖，中性色不算
function warmOnly(data, skinMask, w, h) {
  const step = Math.max(1, Math.ceil(Math.max(w, h) / 600));
  const sw = Math.ceil(w / step), sh = Math.ceil(h / step);
  const warm = new Float32Array(sw * sh);
  for (let j = 0; j < sh; j++)
    for (let i = 0; i < sw; i++) {
      const q = (Math.min(h - 1, j * step + (step >> 1)) * w + Math.min(w - 1, i * step + (step >> 1))) * 4;
      const r = data[q], b = data[q + 2];
      warm[j * sw + i] = clamp01(((r - b) / (r || 1) - 0.04) / 0.1);
    }
  // 暖色判定先模糊再套用，避免逐像素跳動造成色塊
  const soft = upsample(boxBlur(warm, sw, sh, radiusFor(sw, sh, 0.012)), sw, sh, w, h);
  const out = new Float32Array(w * h);
  for (let p = 0; p < out.length; p++) out[p] = clamp01(soft[p] * skinMask[p]);
  return out;
}

// 自動曝光：求出讓膚色平均亮度到達目標的曲線 1-(1-v)^gamma
function flashGamma(base, mask, skin) {
  let sum = 0, weight = 0, all = 0, allWeight = 0;
  for (let p = 0; p < base.length; p++) {
    sum += base[p] * skin[p] * mask[p]; weight += skin[p] * mask[p];
    all += base[p] * mask[p]; allWeight += mask[p];
  }
  const mean = weight > allWeight * 0.02 ? sum / weight : all / (allWeight || 1);
  const v = Math.min(0.99, Math.max(0.01, mean));
  return Math.min(CAL.maxGamma, Math.max(1, Math.log(1 - CAL.skinTarget) / Math.log(1 - v)));
}

// 背景比人物亮多少（0～1），用來判斷背光
function backlight(base, mask) {
  let p = 0, pn = 0, b = 0, bn = 0;
  for (let i = 0; i < mask.length; i++) {
    p += base[i] * mask[i]; pn += mask[i];
    b += base[i] * (1 - mask[i]); bn += 1 - mask[i];
  }
  return pn > 1 && bn > 1 ? clamp01((b / bn - p / pn - 0.1) / 0.3) : 0;
}

const isSkin = (r, g, b) => {
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  // 綠紅比下限排除紅色衣物
  return cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173 && g > r * 0.52;
};

// 膚色偏黃的程度決定去黃量：目標紅藍比見 CAL.skinRB，只往冷調修，最多修到 0.55。
// 增益整體再正規化，讓去黃不改變膚色亮度（亮度由明暗曲線決定）
function whiteBalance(data, mask, skin) {
  let r = 0, g = 0, b = 0;
  for (let p = 0; p < mask.length; p++) {
    const i = p * 4;
    if (mask[p] > 0.5 && skin[p] > 0.5) { r += data[i]; g += data[i + 1]; b += data[i + 2]; }
  }
  if (!r || !b) return [1, 1, 1];
  const c = Math.min(1, Math.max(0.55, Math.pow((CAL.skinRB * b) / r, 0.85)));
  const gains = [Math.pow(c, 0.6), Math.pow(c, 0.35), 1];
  const keep = luma(r, g, b) / luma(r * gains[0], g * gains[1], b * gains[2]);
  return gains.map((k) => k * keep);
}

// skinMask：模型分出的臉部與身體皮膚；沒有時退回用顏色判斷
// 只在皮膚的外框內模糊
export function smoothSkin(ch, mask, skin, w, h, smooth) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0, p = 0; y < h; y++)
    for (let x = 0; x < w; x++, p++) {
      if (!mask[p] || skin[p] <= 0.05) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      y1 = y;
    }
  if (x1 < 0) return;
  const r = radiusFor(w, h, 0.004);
  x0 = Math.max(0, x0 - r); y0 = Math.max(0, y0 - r);
  x1 = Math.min(w - 1, x1 + r); y1 = Math.min(h - 1, y1 + r);
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  const blur = ch.map((c) => {
    const crop = new Float32Array(bw * bh);
    for (let y = 0; y < bh; y++) crop.set(c.subarray((y0 + y) * w + x0, (y0 + y) * w + x0 + bw), y * bw);
    return boxBlur(crop, bw, bh, r);
  });
  const [red, green, blue] = ch;
  const [br, bg, bb] = blur;
  for (let y = 0; y < bh; y++)
    for (let x = 0, p = (y0 + y) * w + x0, q = y * bw; x < bw; x++, p++, q++) {
      if (!mask[p] || skin[p] <= 0.05) continue;
      const diff = Math.abs(luma(red[p], green[p], blue[p]) - luma(br[q], bg[q], bb[q]));
      const k = smooth * mask[p] * clamp01(skin[p]) * Math.max(0, 1 - diff / 0.12);
      red[p] += (br[q] - red[p]) * k;
      green[p] += (bg[q] - green[p]) * k;
      blue[p] += (bb[q] - blue[p]) * k;
    }
}

// 高光是低頻效果：以區塊平均縮小後模糊再放大
function highlightGlow(ch, w, h) {
  const step = Math.max(1, Math.ceil(Math.max(w, h) / 1024));
  const sw = Math.ceil(w / step), sh = Math.ceil(h / step);
  const sum = new Float32Array(sw * sh), count = new Float32Array(sw * sh);
  const [red, green, blue] = ch;
  for (let y = 0, p = 0; y < h; y++) {
    const row = ((y / step) | 0) * sw;
    for (let x = 0; x < w; x++, p++) {
      const i = row + ((x / step) | 0);
      const v = 0.299 * red[p] + 0.587 * green[p] + 0.114 * blue[p] - 0.75;
      if (v > 0) sum[i] += v * 4;
      count[i]++;
    }
  }
  for (let i = 0; i < sum.length; i++) sum[i] /= count[i] || 1;
  return upsample(boxBlur(sum, sw, sh, radiusFor(sw, sh, 0.012)), sw, sh, w, h);
}

export function applyFilter(src, mask, params, skinMask = null) {
  const { data, width: w, height: h } = src;
  const { strength, subject, background, smooth, warmth } = params;
  const out = new Uint8ClampedArray(data);
  for (let i = 3; i < out.length; i += 4) out[i] = 255;
  if (strength <= 0) return out;

  const n = w * h;
  const ch = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];

  // 1–3：閃光曝光（以底層亮度換算增益）、去黃、色溫
  const base = baseLuma(data, w, h);
  const back = mask ? backlight(base, mask) : 0;
  const amount = subject * 2; // 滑桿中間＝量測值
  const skin = mask ? (skinMask ? warmOnly(data, skinMask, w, h) : skinMap(data, mask, w, h)) : null;
  const gamma = mask ? flashGamma(base, mask, skin) : 1.15;
  const flesh = new Float32Array(256), cloth = new Float32Array(256), scene = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const v = i / 255;
    // 近黑保持黑：模型偶爾把暗處背景認成人，提亮會變成灰霧
    const fleshToe = smoothstep((v - 0.03) / 0.22), clothToe = clamp01((v - 0.12) / 0.25);
    flesh[i] = clamp01(v + (1 - Math.pow(1 - v, gamma) - v) * amount * fleshToe);
    cloth[i] = clamp01(v + (1 - Math.pow(1 - v, 1 + (gamma - 1) * CAL.clothShare) - v) * amount * clothToe);
    let t = mask ? Math.pow(v, 1 - CAL.backLift * back) : flesh[i];
    if (mask) {
      t -= (CAL.highlight + CAL.backHighlight * back) * Math.max(0, t - 0.55);
      t *= 1 - 0.5 * background;
    }
    scene[i] = t;
  }
  const [red, green, blue] = ch;
  const [coolR, coolG, coolB] = mask ? whiteBalance(data, mask, skin) : [1, 1, 1];
  const warmR = 1 + 0.08 * warmth, warmB = 1 - 0.08 * warmth;
  // 提亮時超過 0.9 的部分漸近 1，避免死白
  const soft = (v, gain) => (gain > 1 && v > 0.9 ? 0.9 + 0.1 * (1 - Math.exp((0.9 - v) / 0.1)) : clamp01(v));
  for (let p = 0; p < n; p++) {
    const m = mask ? mask[p] : 0;
    const level = Math.round(base[p] * 255);
    const k = mask ? clamp01(skin[p]) : 0;
    const lit = cloth[level] + (flesh[level] - cloth[level]) * k;
    const target = mask ? scene[level] + (lit - scene[level]) * m : scene[level];
    const gain = Math.min(5, target / Math.max(0.03, level / 255));
    const weight = 0.05 + m * (0.3 + 0.65 * k); // 去黃以膚色為主，衣服與頭髮不跟著偏藍
    red[p] = soft((data[p * 4] / 255) * gain * (1 + (coolR - 1) * weight) * warmR, gain);
    green[p] = soft((data[p * 4 + 1] / 255) * gain * (1 + (coolG - 1) * weight), gain);
    blue[p] = soft((data[p * 4 + 2] / 255) * gain * (1 + (coolB - 1) * weight) * warmB, gain);
  }

  // 4：只對人物的膚色區域柔膚，亮度差大（邊緣、五官）處保留
  if (mask && smooth > 0) smoothSkin(ch, mask, skin, w, h, smooth);

  // 5：高光柔暈（screen）
  const glow = highlightGlow(ch, w, h);

  // 6：依強度與原圖混合
  for (let c = 0; c < 3; c++) {
    const channel = ch[c];
    for (let p = 0, i = c; p < n; p++, i += 4) {
      const g = glow[p] > 1 ? 0.1 : 0.1 * glow[p];
      const v = (1 - (1 - channel[p]) * (1 - g)) * 255;
      out[i] = data[i] + (v - data[i]) * strength;
    }
  }
  return out;
}
