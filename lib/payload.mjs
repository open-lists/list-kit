import { createHash } from 'node:crypto';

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
 * also carries `iconSha256`, and the catalog downloads the file from GitHub at `commit`.
 */
export function buildPayload(list, { tags, repository, commit }) {
  const settings = list.settings.data;
  const categories = new Map(settings.sections.map((section) =>
    [section.id, section.catalogCategory ?? settings.catalogCategory]));
  const icons = new Map(list.icons.map((icon) => [icon.slug, icon.sha256]));

  const entries = list.entries.map((entry) => {
    // "$schema" only helps editors, and "catalogCategory" travels as `category`.
    const { $schema, catalogCategory, ...data } = entry.data;
    const category = catalogCategory ?? categories.get(data.section);
    const iconSha256 = icons.get(entry.slug);
    // The category can come from list.json, so it has to move the fingerprint as well.
    return { slug: entry.slug, sha256: fingerprint({ category, data }), ...(iconSha256 && { iconSha256 }), category, data };
  });

  const used = [...new Set(entries.flatMap((entry) => entry.data.tags))].sort();
  return {
    schema: 1,
    repository,
    commit,
    list: { title: settings.title, catalogCategory: settings.catalogCategory },
    tags: Object.fromEntries(used.map((code) => [code, tags[code]])),
    entries,
  };
}
