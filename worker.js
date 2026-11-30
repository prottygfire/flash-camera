import { filterImage } from './render.js';

self.onmessage = async ({ data: { image, mask, params } }) => {
  try {
    const canvas = new OffscreenCanvas(image.width, image.height);
    canvas.getContext('2d').putImageData(filterImage(image, mask, params), 0, 0);
    self.postMessage({ blob: await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 }) });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
