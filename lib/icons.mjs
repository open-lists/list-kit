import { readPng } from './formats.mjs';

export const ICON_MIN_SIDE = 128;
export const ICON_MAX_SIDE = 512;
export const ICON_MAX_BYTES = 102_400;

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
