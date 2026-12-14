import { createHash } from 'node:crypto';
import { closeSync, existsSync, lstatSync, openSync, readdirSync, readFileSync, readSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ICON_MAX_BYTES } from './icons.mjs';

export const KIT_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
export const ENTRY_PATH = /^entries\/([^/]+)\.json$/;
export const ICON_PATH = /^icons\/([^/]+)\.png$/;

export function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function readSchema(name) {
  return readJson(join(KIT_ROOT, 'schema', `${name}.schema.json`));
}

export function readTags(path = join(KIT_ROOT, 'data', 'tags.json')) {
  return readJson(path);
}

/** Codes of the catalog categories a list or an entry can be published in. */
export function readCategories() {
  return readJson(join(KIT_ROOT, 'data', 'categories.json'));
}

function readDocument(dir, file) {
  const text = readFileSync(join(dir, file), 'utf8');
  try {
    return { file, text, data: JSON.parse(text) };
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return { file, text, error };
  }
}

/**
 * Splits the content of a folder into regular files whose path matches `pattern` and strays.
 * A symbolic link is always a stray: in a pull request it could point anywhere on the runner.
 */
function scanFolder(dir, folder, pattern) {
  const stat = lstatSync(join(dir, folder), { throwIfNoEntry: false });
  if (!stat) return { files: [], strays: [] };
  if (!stat.isDirectory()) return { files: [], strays: [folder] };
  const files = [];
  const strays = [];
  const items = readdirSync(join(dir, folder), { withFileTypes: true });
  for (const item of items.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const file = `${folder}/${item.name}`;
    const match = item.isFile() ? pattern.exec(file) : null;
    if (match) files.push({ slug: match[1], file });
    else if (item.name !== '.gitkeep') strays.push(file);
  }
  return { files, strays };
}

/**
 * Reads an icon, but never more than ICON_MAX_BYTES of it. `sha256` is null for a file over
 * that limit, because a hash of its start would describe a different file.
 */
function readIcon(dir, { slug, file }) {
  const path = join(dir, file);
  const { size } = lstatSync(path);
  const bytes = Buffer.alloc(Math.min(size, ICON_MAX_BYTES));
  const descriptor = openSync(path, 'r');
  try {
    readSync(descriptor, bytes, 0, bytes.length, 0);
  } finally {
    closeSync(descriptor);
  }
  return { slug, file, size, bytes, sha256: size > ICON_MAX_BYTES ? null : createHash('sha256').update(bytes).digest('hex') };
}

/**
 * Reads list.json and everything under entries/ and icons/ without judging it.
 * A document that is not valid JSON carries `error` instead of `data`.
 * `strays` are paths under the two folders that are not <name>.json or <name>.png files.
 */
export function loadList(dir) {
  const settings = existsSync(join(dir, 'list.json')) ? readDocument(dir, 'list.json') : null;
  const entries = scanFolder(dir, 'entries', ENTRY_PATH);
  const icons = scanFolder(dir, 'icons', ICON_PATH);
  return {
    dir,
    settings,
    entries: entries.files.map(({ slug, file }) => ({ slug, ...readDocument(dir, file) })),
    icons: icons.files.map((icon) => readIcon(dir, icon)),
    strays: [...entries.strays, ...icons.strays],
  };
}

/** Like loadList, but throws on the first document that is missing or not valid JSON. */
export function loadValidList(dir) {
  const list = loadList(dir);
  if (!list.settings) throw new Error(`${join(dir, 'list.json')} does not exist`);
  for (const document of [list.settings, ...list.entries]) {
    if (document.error) throw new Error(`${document.file}: ${document.error.message}`);
  }
  return list;
}

// A list that was never published has no lock, and a list that was never maintained has no stats.
function readOptionalMap(path) {
  return existsSync(path) ? readJson(path) : {};
}

/** catalog.lock.json: slug -> { id, url } of the entry in the catalog. */
export function readLock(dir) {
  return readOptionalMap(join(dir, 'catalog.lock.json'));
}

/** stats.json: slug -> { stars, archived } collected by bin/maintain.mjs. */
export function readStats(dir) {
  return readOptionalMap(join(dir, 'stats.json'));
}

/** Writes a map with sorted keys, so the same content always gives the same bytes. */
export function writeSortedJson(path, map) {
  const sorted = Object.fromEntries(Object.keys(map).sort().map((key) => [key, map[key]]));
  writeFileSync(path, `${JSON.stringify(sorted, null, 2)}\n`);
}
