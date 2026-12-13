import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const KIT_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
export const ENTRY_PATH = /^entries\/([^/]+)\.json$/;

export function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function readSchema(name) {
  return readJson(join(KIT_ROOT, 'schema', `${name}.schema.json`));
}

export function readTags(path = join(KIT_ROOT, 'data', 'tags.json')) {
  return readJson(path);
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
 * Reads list.json and everything under entries/ without judging it.
 * A document that is not valid JSON carries `error` instead of `data`.
 * `strays` are paths under entries/ that are not <name>.json files.
 */
export function loadList(dir) {
  const settings = existsSync(join(dir, 'list.json')) ? readDocument(dir, 'list.json') : null;
  const entries = [];
  const strays = [];
  const entriesDir = join(dir, 'entries');
  const names = existsSync(entriesDir) ? readdirSync(entriesDir, { withFileTypes: true }) : [];
  for (const item of names.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const file = `entries/${item.name}`;
    if (item.isFile() && item.name.endsWith('.json')) {
      entries.push({ slug: item.name.slice(0, -'.json'.length), ...readDocument(dir, file) });
    } else if (item.name !== '.gitkeep') {
      strays.push(file);
    }
  }
  return { dir, settings, entries, strays };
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
