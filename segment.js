// MediaPipe 人像分割，模型與 wasm 全部由本站提供
import { FilesetResolver, ImageSegmenter } from './vendor/mediapipe/vision_bundle.mjs';

export async function loadSegmenter() {
  const fileset = await FilesetResolver.forVisionTasks('./vendor/mediapipe/wasm');
  const segmenter = await ImageSegmenter.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: './vendor/mediapipe/selfie_segmenter.tflite', delegate: 'CPU' },
    runningMode: 'IMAGE',
    outputConfidenceMasks: true,
    outputCategoryMask: false,
  });
  return (canvas) => {
    const result = segmenter.segment(canvas);
    const m = result.confidenceMasks[0];
    const out = { mask: m.getAsFloat32Array().slice(), width: m.width, height: m.height };
    result.close();
    return out;
  };
}
