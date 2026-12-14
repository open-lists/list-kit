import { crc32 } from 'node:zlib';

const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');
// Length, type and checksum around the data of every PNG chunk.
const PNG_CHUNK_OVERHEAD = 12;
const PNG_METADATA = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt']);

const emptyResult = () => ({ width: null, height: null, animated: false, metadata: [], defect: null });

/**
 * Walks the chunks of a PNG without decoding the image. `defect` names the first thing that
 * breaks the format, or is null. `width` and `height` are set as soon as IHDR was readable.
 * `metadata` names the chunks that can carry EXIF, XMP or text.
 */
export function readPng(bytes) {
  const png = emptyResult();
  const broken = (defect) => ({ ...png, defect });
  if (!isPng(bytes)) return broken('it has no PNG signature');

  let offset = PNG_SIGNATURE.length;
  let hasImageData = false;
  while (offset + PNG_CHUNK_OVERHEAD <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const end = offset + PNG_CHUNK_OVERHEAD + length;
    const type = bytes.toString('latin1', offset + 4, offset + 8);
    if (!/^[A-Za-z]{4}$/.test(type)) return broken(`there is no valid chunk at byte ${offset}`);
    if (end > bytes.length) return broken(`its ${type} chunk is cut off`);
    if (crc32(bytes.subarray(offset + 4, end - 4)) !== bytes.readUInt32BE(end - 4)) {
      return broken(`the checksum of its ${type} chunk is wrong`);
    }

    const first = offset === PNG_SIGNATURE.length;
    if (first !== (type === 'IHDR') || (first && length !== 13)) {
      return broken('it does not start with exactly one IHDR chunk');
    }
    if (first) {
      png.width = bytes.readUInt32BE(offset + 8);
      png.height = bytes.readUInt32BE(offset + 12);
    }
    if (type === 'acTL') png.animated = true;
    if (PNG_METADATA.has(type) && !png.metadata.includes(type)) png.metadata.push(type);
    if (type === 'IDAT') hasImageData = true;
    if (type === 'IEND') {
      if (end < bytes.length) return broken(`it has ${bytes.length - end} more bytes after its IEND chunk`);
      return hasImageData ? png : broken('it has no IDAT chunk');
    }
    offset = end;
  }
  return broken('it ends without an IEND chunk');
}

// SOF0 to SOF15 without DHT (C4), JPG (C8) and DAC (CC), which share the range.
const isFrameHeader = (marker) => marker >= 0xC0 && marker <= 0xCF && ![0xC4, 0xC8, 0xCC].includes(marker);
const isRestart = (marker) => marker >= 0xD0 && marker <= 0xD7;

/** Names an APPn or comment segment that is neither JFIF, an ICC profile nor the Adobe colour marker. */
function jpegMetadata(marker, data) {
  const starts = (text) => data.subarray(0, text.length).equals(Buffer.from(text, 'latin1'));
  if (marker === 0xFE) return 'COM';
  if (marker < 0xE0 || marker > 0xEF) return null;
  if (marker === 0xE0 && (starts('JFIF\0') || starts('JFXX\0'))) return null;
  if (marker === 0xE2 && starts('ICC_PROFILE\0')) return null;
  if (marker === 0xEE && starts('Adobe')) return null;
  if (marker === 0xE1) return starts('Exif\0') ? 'EXIF' : starts('http://ns.adobe.com/') ? 'XMP' : 'APP1';
  return `APP${marker - 0xE0}`;
}

/** Walks the segments of a JPEG. Same result as readPng. */
export function readJpeg(bytes) {
  const jpeg = emptyResult();
  const broken = (defect) => ({ ...jpeg, defect });
  let offset = 2;
  let hasScan = false;
  while (offset + 2 <= bytes.length) {
    if (bytes[offset] !== 0xFF) return broken(`there is no valid segment at byte ${offset}`);
    const marker = bytes[offset + 1];
    if (marker === 0xFF) { // fill byte
      offset += 1;
      continue;
    }
    if (marker === 0xD9) {
      const rest = bytes.length - offset - 2;
      if (rest > 0) return broken(`it has ${rest} more bytes after its end marker`);
      if (jpeg.width === null || !hasScan) return broken('it has no image data');
      return jpeg;
    }
    if (marker < 0xC0 || isRestart(marker) || marker === 0xD8) return broken(`there is no valid segment at byte ${offset}`);
    const length = offset + 4 <= bytes.length ? bytes.readUInt16BE(offset + 2) : 0;
    const end = offset + 2 + length;
    if (length < 2 || end > bytes.length) return broken(`its segment at byte ${offset} is cut off`);
    const data = bytes.subarray(offset + 4, end);

    if (isFrameHeader(marker)) {
      if (jpeg.width !== null || data.length < 6) return broken('it does not have exactly one frame header');
      jpeg.height = data.readUInt16BE(1);
      jpeg.width = data.readUInt16BE(3);
    }
    const found = jpegMetadata(marker, data);
    if (found && !jpeg.metadata.includes(found)) jpeg.metadata.push(found);
    offset = end;
    if (marker === 0xDA) {
      hasScan = true;
      // Inside a scan FF is always followed by 00 or a restart marker; anything else ends it.
      while (offset < bytes.length && !(bytes[offset] === 0xFF && bytes[offset + 1] !== 0 && !isRestart(bytes[offset + 1]))) offset += 1;
    }
  }
  return broken('it ends without an end marker');
}

const readUInt24 = (bytes, offset) => bytes.readUIntLE(offset, 3);

/** Width and height from the header of a lossy or lossless WebP bitstream, or null when it is broken. */
function webpFrameSize(type, data) {
  if (type === 'VP8 ') {
    if (data.length < 10 || data.toString('hex', 3, 6) !== '9d012a') return null;
    return { width: data.readUInt16LE(6) & 0x3FFF, height: data.readUInt16LE(8) & 0x3FFF };
  }
  if (data.length < 5 || data[0] !== 0x2F) return null;
  const bits = data.readUInt32LE(1);
  return { width: (bits & 0x3FFF) + 1, height: ((bits >>> 14) & 0x3FFF) + 1 };
}

/** Walks the RIFF chunks of a WebP. Same result as readPng. */
export function readWebp(bytes) {
  const webp = emptyResult();
  const broken = (defect) => ({ ...webp, defect });
  let hasFrame = false;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const type = bytes.toString('latin1', offset, offset + 4);
    const start = offset + 8;
    const end = start + bytes.readUInt32LE(offset + 4);
    if (!/^[A-Z0-9]{3}[A-Z0-9 ]$/.test(type)) return broken(`there is no valid chunk at byte ${offset}`);
    const data = bytes.subarray(start, end);

    if (type === 'VP8X') {
      if (offset !== 12 || data.length < 10) return broken('its VP8X chunk is in the wrong place or cut off');
      webp.width = readUInt24(data, 4) + 1;
      webp.height = readUInt24(data, 7) + 1;
    }
    if (type === 'ANIM' || type === 'ANMF') webp.animated = true;
    if (type === 'EXIF' || type === 'XMP ') webp.metadata.push(type.trim());
    if (type === 'VP8 ' || type === 'VP8L') {
      const size = hasFrame ? null : webpFrameSize(type, data);
      if (size === null) return broken('it does not have exactly one readable image');
      if (webp.width !== null && (webp.width !== size.width || webp.height !== size.height)) {
        return broken('its header states other dimensions than its image');
      }
      Object.assign(webp, size);
      hasFrame = true;
    }
    if (end > bytes.length) return broken(`its ${type.trim()} chunk is cut off`);
    // Chunks are padded to an even length.
    offset = end + (end % 2);
  }
  if (offset !== bytes.length) return broken('its last chunk is cut off');
  if (bytes.readUInt32LE(4) + 8 !== bytes.length) return broken('its size does not match its RIFF header');
  if (!hasFrame && !webp.animated) return broken('it has no image data');
  return webp;
}

const isPng = (bytes) => bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE);
const isJpeg = (bytes) => bytes.length > 2 && bytes[0] === 0xFF && bytes[1] === 0xD8;
const isWebp = (bytes) => bytes.length >= 12
  && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP';

/** Recognises a format by its first bytes: { extension, read }, or null for anything else. */
export function detectFormat(bytes) {
  if (isPng(bytes)) return { extension: 'png', read: readPng };
  if (isJpeg(bytes)) return { extension: 'jpg', read: readJpeg };
  if (isWebp(bytes)) return { extension: 'webp', read: readWebp };
  return null;
}
