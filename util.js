export function fitWithin(w, h, max) {
  const s = Math.min(1, max / Math.max(w, h));
  return { width: Math.round(w * s), height: Math.round(h * s), scaled: s < 1 };
}

export function hasPerson(mask) {
  let n = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i] > 0.5) n++;
  return n >= mask.length * 0.02;
}

export function createLatestGuard() {
  let latest = 0;
  return () => {
    const ticket = ++latest;
    return () => ticket === latest;
  };
}
