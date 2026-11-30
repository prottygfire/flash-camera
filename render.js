// 全尺寸套濾鏡並編成 JPEG；主執行緒與背景執行緒共用
import { applyFilter, resizeMask, resizeSkin } from './filter.js';
import { relight } from './relight.js';

// depth 有值代表夜景模式
export function filterImage(image, mask, params, depth = null) {
  const m = mask && resizeMask(mask.mask, mask.width, mask.height, image.width, image.height);
  const skin = mask && resizeSkin(mask.skin, mask.width, mask.height, image.width, image.height);
  const pixels = depth ? relight(image, depth, m, skin, params) : applyFilter(image, m, params, skin);
  return new ImageData(pixels, image.width, image.height);
}
