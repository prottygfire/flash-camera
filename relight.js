// 夜景打光：用深度圖模擬閃光「近亮遠暗」。純像素處理，不碰 DOM。
export const NIGHT = {
  falloff: 2, // 隨距離衰減的次方
  target: 0.22, // 主角打光後的線性亮度
  maxGain: 7,
  neutral: 0.55, // 受光處去掉環境色偏的比例
  ambient: 0.85, // 沒照到的地方略壓暗
  knee: 0.7, // 超過後漸近 1，避免死白
};

const LIN = Float32Array.from({ length: 256 }, (_, v) => Math.pow(v / 255, 2.2));
const ENC = Uint8ClampedArray.from({ length: 4097 }, (_, i) => Math.round(255 * Math.pow(i / 4096, 1 / 2.2)));
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

function upsample({ data, width: sw, height: sh }, w, h) {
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
      const upper = data[top + left[x]] + (data[top + right[x]] - data[top + left[x]]) * tx[x];
      const lower = data[bottom + left[x]] + (data[bottom + right[x]] - data[bottom + left[x]]) * tx[x];
      out[p] = upper + (lower - upper) * ty;
    }
  }
  return out;
}

// 抽樣後排序，取分位數用
function sorted(values, keep) {
  const picked = [];
  for (let p = 0; p < values.length; p += 7) if (keep(p)) picked.push(values[p]);
  return picked.sort((a, b) => a - b);
}

// depth：值越大越近（0～1）。mask／skin 與影像同尺寸，可為 null
export function relight(src, depth, mask, skin, params) {
  const { data, width: w, height: h } = src;
  const { strength, subject, background, warmth } = params;
  const out = new Uint8ClampedArray(data);
  for (let i = 3; i < out.length; i += 4) out[i] = 255;
  if (strength <= 0) return out;

  const n = w * h;
  const d = upsample(depth, w, h);
  const all = sorted(d, () => true);

  // 主角深度：臉與皮膚優先，其次人物，都沒有就取畫面最近的部分
  let found = skin && mask ? sorted(d, (p) => skin[p] > 0.5 && mask[p] > 0.5) : [];
  const onPerson = found.length >= 20 || (mask ? sorted(d, (p) => mask[p] > 0.7).length >= 20 : false);
  if (found.length < 20 && mask) found = sorted(d, (p) => mask[p] > 0.7);
  if (found.length < 20) found = all.slice(Math.floor(all.length * 0.7));
  const near = found[found.length >> 1];
  const far = Math.min(all[Math.floor(all.length * 0.15)], near * 0.6);

  const weight = new Float32Array(n);
  for (let p = 0; p < n; p++) weight[p] = Math.pow(clamp01((d[p] - far) / (near - far || 1)), NIGHT.falloff);

  // 受光主角目前的亮度與色偏
  const sum = [0, 0, 0];
  let count = 0;
  for (let p = 0; p < n; p += 3) {
    if (weight[p] <= 0.9 || (onPerson && mask[p] <= 0.5)) continue;
    for (let c = 0; c < 3; c++) sum[c] += LIN[data[p * 4 + c]];
    count++;
  }
  const mean = sum.map((v) => v / (count || 1));
  const lum = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const y = lum(...mean) || 0.01;
  const gain = Math.min(NIGHT.maxGain, Math.max(1, (NIGHT.target * subject * 2) / y));
  const balance = mean.map((v) => Math.pow(y / (v || 0.001), NIGHT.neutral));
  const keep = y / (lum(mean[0] * balance[0], mean[1] * balance[1], mean[2] * balance[2]) || y);
  const color = balance.map((v) => v * keep);
  const tint = [1 + 0.08 * warmth, 1, 1 - 0.08 * warmth];
  const ambient = NIGHT.ambient - 0.35 * background;

  for (let p = 0; p < n; p++) {
    const a = weight[p];
    const base = 1 - (1 - ambient) * (1 - a);
    for (let c = 0; c < 3; c++) {
      const i = p * 4 + c;
      let v = LIN[data[i]] * base * (1 + (gain - 1) * a) * (1 + (color[c] - 1) * a) * tint[c];
      if (v > NIGHT.knee) v = NIGHT.knee + (1 - NIGHT.knee) * (1 - Math.exp(-(v - NIGHT.knee) / (1 - NIGHT.knee)));
      const lit = ENC[(clamp01(v) * 4096) | 0];
      out[i] = data[i] + (lit - data[i]) * strength;
    }
  }
  return out;
}
