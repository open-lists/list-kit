import { crc32 } from 'node:zlib';

export const ICON_MIN_SIDE = 128;
export const ICON_MAX_SIDE = 512;
export const ICON_MAX_BYTES = 102_400;

const SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');
// Length, type and checksum around the data of every chunk.
const CHUNK_OVERHEAD = 12;

/**
 * Walks the chunks of a PNG without decoding the image. `defect` names the first thing that
 * breaks the format, or is null. `width` and `height` are set as soon as IHDR was readable.
 */
export function readPng(bytes) {
  const png = { width: null, height: null, animated: false, defect: null };
  const broken = (defect) => ({ ...png, defect });
  if (!bytes.subarray(0, SIGNATURE.length).equals(SIGNATURE)) return broken('it has no PNG signature');

  let offset = SIGNATURE.length;
  let hasImageData = false;
  while (offset + CHUNK_OVERHEAD <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const end = offset + CHUNK_OVERHEAD + length;
    const type = bytes.toString('latin1', offset + 4, offset + 8);
    if (!/^[A-Za-z]{4}$/.test(type)) return broken(`there is no valid chunk at byte ${offset}`);
    if (end > bytes.length) return broken(`its ${type} chunk is cut off`);
    if (crc32(bytes.subarray(offset + 4, end - 4)) !== bytes.readUInt32BE(end - 4)) {
      return broken(`the checksum of its ${type} chunk is wrong`);
    }

    const first = offset === SIGNATURE.length;
    if (first !== (type === 'IHDR') || (first && length !== 13)) {
      return broken('it does not start with exactly one IHDR chunk');
    }
    if (first) {
      png.width = bytes.readUInt32BE(offset + 8);
      png.height = bytes.readUInt32BE(offset + 12);
    }
    if (type === 'acTL') png.animated = true;
    if (type === 'IDAT') hasImageData = true;
    if (type === 'IEND') {
      if (end < bytes.length) return broken(`it has ${bytes.length - end} more bytes after its IEND chunk`);
      return hasImageData ? png : broken('it has no IDAT chunk');
    }
    offset = end;
  }
  return broken('it ends without an IEND chunk');
}

/** Returns what is wrong with an icon loaded by loadList, as { rule, message, fix }. */
export function checkIcon({ size, bytes }) {
  const found = [];
  const add = (rule, message, fix) => found.push({ rule, message, fix });
  const { width, height, animated, defect } = readPng(bytes);
  const pixels = `${width} x ${height} px`;

  if (size > ICON_MAX_BYTES) {
    add('icon-bytes', `The icon has ${size} bytes; the limit is ${ICON_MAX_BYTES}.`,
      'Scale it down or run it through a PNG optimizer such as oxipng or pngquant.');
  }
  // loadList reads only the start of a file over the limit, so that one always looks cut off.
  if (defect && (size <= ICON_MAX_BYTES || width === null)) {
    add('icon-format', `The file is not a valid PNG image: ${defect}.`,
      'Open the original in an image editor and export it as PNG. Renaming another format to ".png" does not convert it.');
  }
  if (animated) {
    add('icon-animated', 'The icon is an animated PNG (it has an acTL chunk).', 'Export a single frame as a still PNG.');
  }
  if (width === null) return found;
  if (width !== height) {
    add('icon-dimensions', `The icon is ${pixels}, which is not a square.`,
      `Center it on a transparent square with a side of ${ICON_MIN_SIDE} to ${ICON_MAX_SIDE} px; do not stretch it.`);
  } else if (width < ICON_MIN_SIDE) {
    add('icon-dimensions', `The icon is ${pixels}; the smallest allowed side is ${ICON_MIN_SIDE} px.`,
      'Take a larger original or an SVG from the project and export that; do not enlarge the small one.');
  } else if (width > ICON_MAX_SIDE) {
    add('icon-dimensions', `The icon is ${pixels}; the largest allowed side is ${ICON_MAX_SIDE} px.`,
      `Scale it down to ${ICON_MAX_SIDE} x ${ICON_MAX_SIDE} px or less.`);
  }
  return found;
}
