// Depth Anything V2 Small：輸出相對深度（0～1，越大越近）
import * as ort from './vendor/depth/ort.wasm.min.mjs';

ort.env.wasm.numThreads = 1; // 多執行緒需要特殊 HTTP 標頭，GitHub Pages 給不了
ort.env.wasm.wasmPaths = new URL('./vendor/depth/', self.location).href;

const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];
let session = null;

async function infer(image) {
  session ||= await ort.InferenceSession.create('./vendor/depth/model_q4f16.onnx', { executionProviders: ['wasm'] });
  // 長邊 518、兩邊為 14 的倍數
  const scale = 518 / Math.max(image.width, image.height);
  const w = Math.max(14, Math.round((image.width * scale) / 14) * 14);
  const h = Math.max(14, Math.round((image.height * scale) / 14) * 14);
  const source = new OffscreenCanvas(image.width, image.height);
  source.getContext('2d').putImageData(image, 0, 0);
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source, 0, 0, w, h);
  const pixels = ctx.getImageData(0, 0, w, h).data;
  const input = new Float32Array(3 * w * h);
  for (let p = 0; p < w * h; p++)
    for (let c = 0; c < 3; c++) input[c * w * h + p] = (pixels[p * 4 + c] / 255 - MEAN[c]) / STD[c];
  const result = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, h, w]) });
  const output = result[session.outputNames[0]];
  const [height, width] = output.dims.slice(-2);
  const data = Float32Array.from(output.data);
  let min = Infinity, max = -Infinity;
  for (const v of data) { if (v < min) min = v; if (v > max) max = v; }
  for (let i = 0; i < data.length; i++) data[i] = (data[i] - min) / (max - min || 1);
  return { data, width, height };
}

self.onmessage = async ({ data: { image } }) => {
  try {
    self.postMessage({ depth: await infer(image) });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
