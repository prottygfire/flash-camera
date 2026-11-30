// 全尺寸套濾鏡並編成 JPEG；主執行緒與背景執行緒共用
import { applyFilter, resizeMask, resizeSkin } from './filter.js';

export function filterImage(image, mask, params) {
  const m = mask && resizeMask(mask.mask, mask.width, mask.height, image.width, image.height);
  const skin = mask && resizeSkin(mask.skin, mask.width, mask.height, image.width, image.height);
  return new ImageData(applyFilter(image, m, params, skin), image.width, image.height);
}
