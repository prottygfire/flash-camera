// 不壓縮的 ZIP（JPEG 再壓沒有效益）；單一檔案上限 4 GB
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function record(size, fields) {
  const view = new DataView(new ArrayBuffer(size));
  for (const [offset, bytes, value] of fields) view[bytes === 4 ? 'setUint32' : 'setUint16'](offset, value, true);
  return new Uint8Array(view.buffer);
}

export async function buildZip(files, date = new Date()) {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const parts = [], central = [];
  let offset = 0;
  for (const { name, blob } of files) {
    const nameBytes = new TextEncoder().encode(name);
    const crc = crc32(new Uint8Array(await blob.arrayBuffer()));
    // 0x800：檔名是 UTF-8
    const local = record(30, [[0, 4, 0x04034b50], [4, 2, 20], [6, 2, 0x800], [10, 2, time], [12, 2, day],
      [14, 4, crc], [18, 4, blob.size], [22, 4, blob.size], [26, 2, nameBytes.length]]);
    central.push(record(46, [[0, 4, 0x02014b50], [4, 2, 20], [6, 2, 20], [8, 2, 0x800], [12, 2, time], [14, 2, day],
      [16, 4, crc], [20, 4, blob.size], [24, 4, blob.size], [28, 2, nameBytes.length], [42, 4, offset]]), nameBytes);
    parts.push(local, nameBytes, blob);
    offset += local.length + nameBytes.length + blob.size;
  }
  const centralSize = central.reduce((sum, part) => sum + part.length, 0);
  const end = record(22, [[0, 4, 0x06054b50], [8, 2, files.length], [10, 2, files.length], [12, 4, centralSize], [16, 4, offset]]);
  return new Blob([...parts, ...central, end], { type: 'application/zip' });
}
