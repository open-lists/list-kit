import { detectFormat } from './formats.mjs';

export const IMAGE_MIN_SIDE = 320;
export const IMAGE_MAX_SIDE = 3840;
export const IMAGE_MAX_BYTES = 1_048_576;

const NAMES = { png: 'PNG', jpg: 'JPEG', webp: 'WebP' };

/**
 * Returns what is wrong with an image of an entry, as { rule, message, fix }. `bytes` holds the
 * whole file, or its first IMAGE_MAX_BYTES bytes when `size` is over that limit.
 */
export function checkImage({ name, size, bytes }) {
  const found = [];
  const add = (rule, message, fix) => found.push({ rule, message, fix });
  const tooBig = size > IMAGE_MAX_BYTES;

  if (tooBig) {
    add('image-bytes', `The image has ${size} bytes; the limit is ${IMAGE_MAX_BYTES}.`,
      'Save it as WebP or JPEG, or scale it down.');
  }
  const format = detectFormat(bytes);
  if (!format) {
    add('image-format', 'The file is not a PNG, JPEG or WebP image.',
      'Open the original in an image editor and export it in one of these formats.');
    return found;
  }
  if (!name.endsWith(`.${format.extension}`)) {
    add('image-format', `The file is a ${NAMES[format.extension]} image, but its name says otherwise.`,
      `Rename it to end with ".${format.extension}" and update "images" in the entry.`);
  }

  const { width, height, animated, metadata, defect } = format.read(bytes);
  // A file over the limit is read only in part, so past its header it always looks cut off.
  if (defect && (!tooBig || width === null)) {
    add('image-format', `The file is not a valid ${NAMES[format.extension]} image: ${defect}.`,
      'Open the original in an image editor and export it again.');
  }
  if (animated) {
    add('image-animated', 'The image is animated.', 'Export a single frame as a still image.');
  }
  if (metadata.length > 0) {
    add('image-metadata', `The file carries hidden metadata: ${metadata.join(', ')}. It can hold a location, names or file paths.`,
      'Remove it, for example with "exiftool -all= <file>", and turn a rotated photo upright first.');
  }
  if (width !== null && (Math.min(width, height) < IMAGE_MIN_SIDE || Math.max(width, height) > IMAGE_MAX_SIDE)) {
    add('image-dimensions', `The image is ${width} x ${height} px; each side must have ${IMAGE_MIN_SIDE} to ${IMAGE_MAX_SIDE} px.`,
      'Scale a large image down. Replace a small one with a larger original; do not enlarge it.');
  }
  return found;
}
