// 「自然補光」：人物加上接近白色的補光，背景幾乎不動，亮部略收。
// 係數依一張「閃光燈 20」前後圖逐區量測（2026-11-30）；slider 20 ＝量測值。
import { smoothSkin } from './filter.js';

export const FILL = {
  add: [0.12, 0.2, 0.24], // 人物淨增量（乘上像素最亮通道，約等於反射率）
  red: 0.95, // 背景紅色略收
  highlightFrom: 180,
  fade: 0.14, // 亮部往灰靠（燈籠不再那麼橘）
};

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

export function fillLight(src, mask, skin, params) {
  const { data, width: w, height: h } = src;
  const { strength, subject, background, smooth, warmth } = params;
  const out = new Uint8ClampedArray(data);
  for (let i = 3; i < out.length; i += 4) out[i] = 255;
  if (strength <= 0) return out;

  const n = w * h;
  const amount = strength / 0.2; // 20 → 1，100 → 5
  const base = Math.min(1, amount); // 環境調整到 20 就到位，再往上只加補光
  const ch = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  const tint = [1 + 0.08 * warmth, 1, 1 - 0.08 * warmth];

  for (let p = 0; p < n; p++) {
    const i = p * 4;
    const peak = Math.max(data[i], data[i + 1], data[i + 2]);
    const person = mask ? clamp01(mask[p]) : 0;
    const light = peak * person * amount * subject * 2;
    const dim = 1 - 0.35 * background * (1 - person);
    const over = Math.max(0, peak - FILL.highlightFrom) / (255 - FILL.highlightFrom);
    const red = 1 - (1 - FILL.red) * base * (1 - person); // 人物不收紅
    const grey = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    for (let c = 0; c < 3; c++) {
      let v = data[i + c] * (c === 0 ? red : 1);
      v += (grey - v) * FILL.fade * over * base;
      v = v * dim * tint[c];
      // 補光越多越要留餘裕：加在剩餘空間上，不會爆掉
      const add = FILL.add[c] * light;
      if (add > 0) v += (255 - v) * (1 - Math.exp(-add / Math.max(1, 255 - v)));
      ch[c][p] = Math.min(255, v) / 255;
    }
  }

  if (mask && skin && smooth > 0) smoothSkin(ch, mask, skin, w, h, smooth * base);

  for (let c = 0; c < 3; c++)
    for (let p = 0, i = c; p < n; p++, i += 4) out[i] = ch[c][p] * 255;
  return out;
}
