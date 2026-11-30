// MediaPipe 多類別人像分割（背景、頭髮、身體皮膚、臉部皮膚、衣服、配件），檔案全部由本站提供
import { FilesetResolver, ImageSegmenter } from './vendor/mediapipe/vision_bundle.mjs';
import { fitWithin, tileRects, mergeMax, needsTiles } from './util.js';

const MERGE_MAX = 800; // 合併後遮罩的長邊

export async function loadSegmenter() {
  const fileset = await FilesetResolver.forVisionTasks('./vendor/mediapipe/wasm');
  const segmenter = await ImageSegmenter.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: './vendor/mediapipe/selfie_multiclass_256x256.tflite', delegate: 'CPU' },
    runningMode: 'IMAGE',
    outputConfidenceMasks: true,
    outputCategoryMask: false,
  });
  const once = (canvas) => {
    const result = segmenter.segment(canvas);
    const [bg, , body, face] = result.confidenceMasks;
    const { width, height } = bg;
    const background = bg.getAsFloat32Array();
    const bodySkin = body.getAsFloat32Array();
    const faceSkin = face.getAsFloat32Array();
    const mask = new Float32Array(width * height);
    const skin = new Float32Array(width * height);
    for (let i = 0; i < mask.length; i++) {
      mask[i] = 1 - background[i];
      skin[i] = bodySkin[i] + faceSkin[i];
    }
    result.close();
    return { mask, skin, face: faceSkin.slice(), width, height };
  };
  // 遠景再加切塊辨識，小人物才不會漏掉
  return (canvas) => {
    const whole = once(canvas);
    if (!needsTiles(whole.face)) return { mask: whole.mask, skin: whole.skin, width: whole.width, height: whole.height };
    const { width, height } = fitWithin(canvas.width, canvas.height, MERGE_MAX);
    const mask = new Float32Array(width * height);
    const skin = new Float32Array(width * height);
    for (const rect of tileRects(canvas.width, canvas.height)) {
      const full = rect.width === canvas.width && rect.height === canvas.height;
      let found = whole;
      if (!full) {
        const tile = document.createElement('canvas');
        tile.width = rect.width;
        tile.height = rect.height;
        tile.getContext('2d').drawImage(canvas, rect.x, rect.y, rect.width, rect.height, 0, 0, rect.width, rect.height);
        found = once(tile);
      }
      const target = {
        x: Math.round((rect.x * width) / canvas.width), y: Math.round((rect.y * height) / canvas.height),
        width: Math.round((rect.width * width) / canvas.width), height: Math.round((rect.height * height) / canvas.height),
      };
      target.width = Math.min(target.width, width - target.x);
      target.height = Math.min(target.height, height - target.y);
      mergeMax(mask, width, target, found.mask, found.width, found.height);
      mergeMax(skin, width, target, found.skin, found.width, found.height);
    }
    return { mask, skin, width, height };
  };
}
