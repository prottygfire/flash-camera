// MediaPipe 多類別人像分割（背景、頭髮、身體皮膚、臉部皮膚、衣服、配件），檔案全部由本站提供
import { FilesetResolver, ImageSegmenter } from './vendor/mediapipe/vision_bundle.mjs';

export async function loadSegmenter() {
  const fileset = await FilesetResolver.forVisionTasks('./vendor/mediapipe/wasm');
  const segmenter = await ImageSegmenter.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: './vendor/mediapipe/selfie_multiclass_256x256.tflite', delegate: 'CPU' },
    runningMode: 'IMAGE',
    outputConfidenceMasks: true,
    outputCategoryMask: false,
  });
  return (canvas) => {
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
    return { mask, skin, width, height };
  };
}
