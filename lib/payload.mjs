import { createHash } from 'node:crypto';
import { normalizeDescription } from './descriptions.mjs';

/** JSON with object keys sorted at every level and no whitespace. */
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const members = Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`);
    return `{${members.join(',')}}`;
  }
  return JSON.stringify(value);
}

/** SHA-256 of the canonical JSON, so key order and formatting of the file do not matter. */
export function fingerprint(data) {
  return createHash('sha256').update(canonicalJson(data), 'utf8').digest('hex');
}

/**
 * Builds the body of POST /api/v1/catalog/ingest/github from a list that passed validation.
 * The body always carries every entry; the catalog works out what changed. An entry with an icon
 * also carries `iconSha256` and one with images `images` in the order of the entry file. The
 * catalog downloads those files from GitHub at `commit`. The long description travels whole as `body`.
 */
export function buildPayload(list, { tags, repository, commit }) {
  const settings = list.settings.data;
  const categories = new Map(settings.sections.map((section) =>
    [section.id, section.catalogCategory ?? settings.catalogCategory]));
  const icons = new Map(list.icons.map((icon) => [icon.slug, icon.sha256]));
  const bodies = new Map(list.descriptions.map(({ slug, bytes }) => [slug, normalizeDescription(bytes.toString('utf8'))]));
  const imageFiles = new Map(list.images.map((image) => [image.file, image]));

  const entries = list.entries.map((entry) => {
    // "$schema" only helps editors, the categories travel next to the data and images with their hashes.
    const { $schema, catalogCategory, alsoIn, images: listed = [], ...data } = entry.data;
    const category = catalogCategory ?? categories.get(data.section);
    const iconSha256 = icons.get(entry.slug);
    const body = bodies.get(entry.slug);
    const images = listed.map(({ file, alt }) =>
      ({ file, sha256: imageFiles.get(`images/${entry.slug}/${file}`).read().sha256, alt }));
    return {
      slug: entry.slug,
      // The category can come from list.json and the body from a file of its own, so both have to move the fingerprint.
      sha256: fingerprint({ category, ...(alsoIn && { alsoIn }), data, ...(body && { body }) }),
      ...(iconSha256 && { iconSha256 }),
      ...(images.length > 0 && { images }),
      ...(body && { body }),
      category,
      ...(alsoIn && { alsoIn }),
      data,
    };
  });

  const used = [...new Set(entries.flatMap((entry) => entry.data.tags))].sort();
  // A code missing from data/tags.json gets a name made of the code; the catalog creates the tag under it.
  const name = (code) => Object.hasOwn(tags, code) ? tags[code] : code[0].toUpperCase() + code.slice(1).replaceAll('-', ' ');
  return {
    schema: 1,
    repository,
    commit,
    list: { title: settings.title, catalogCategory: settings.catalogCategory },
    tags: Object.fromEntries(used.map((code) => [code, name(code)])),
    entries,
  };
}
