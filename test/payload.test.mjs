import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { KIT_ROOT, loadValidList, readTags } from '../lib/list.mjs';
import { buildPayload, canonicalJson, fingerprint } from '../lib/payload.mjs';

const FIXTURE = join(KIT_ROOT, 'test', 'fixtures', 'awesome-sample');
const SOURCE = { repository: 'example-org/awesome-sample', commit: '0123456789abcdef0123456789abcdef01234567' };
const payload = () => buildPayload(loadValidList(FIXTURE), { tags: readTags(), ...SOURCE });

test('canonicalJson sorts keys at every level and keeps array order', () => {
  assert.equal(canonicalJson({ b: [3, 1, { z: null, a: true }], a: 'x' }), '{"a":"x","b":[3,1,{"a":true,"z":null}]}');
});

test('fingerprint does not depend on key order or file formatting', () => {
  const one = JSON.parse('{"name":"Alpha","tags":["cli","php"],"url":"https://alpha.example.org/"}');
  const two = JSON.parse('{\n  "url": "https://alpha.example.org/",\n  "tags": ["cli", "php"],\n  "name": "Alpha"\n}');
  assert.equal(fingerprint(one), fingerprint(two));
});

test('fingerprint changes with any value, including the order of tags', () => {
  const base = { name: 'Alpha', tags: ['cli', 'php'] };
  assert.notEqual(fingerprint(base), fingerprint({ ...base, name: 'Alpha 2' }));
  assert.notEqual(fingerprint(base), fingerprint({ ...base, tags: ['php', 'cli'] }));
});

test('fingerprint of the alpha-tool fixture is the SHA-256 of its category and sorted compact JSON', () => {
  // Reference value computed outside Node:
  // sha256(json.dumps({"category": category, "data": entry}, sort_keys=True, separators=(",", ":"), ensure_ascii=False))
  const alpha = payload().entries.find((entry) => entry.slug === 'alpha-tool');
  assert.equal(alpha.sha256, '872431462814bfd3bbef9fd58fe0edb8112428a685fae753aea614fbe1eae4e7');
});

test('moving a section to another catalog category changes the fingerprint of its entries', () => {
  const list = loadValidList(FIXTURE);
  const before = buildPayload(list, { tags: readTags(), ...SOURCE }).entries;
  for (const section of list.settings.data.sections) section.catalogCategory = 'cat_system_tools';
  const after = buildPayload(list, { tags: readTags(), ...SOURCE }).entries;
  assert.equal(after[0].category, 'cat_system_tools');
  assert.notEqual(after[0].sha256, before[0].sha256);
});

test('catalogCategory of an entry replaces the category of its section and is left out of the data', () => {
  const list = loadValidList(FIXTURE);
  const build = () => buildPayload(list, { tags: readTags(), ...SOURCE }).entries[0];
  const before = build();
  list.entries[0].data = { ...list.entries[0].data, catalogCategory: 'cat_development_cli' };
  const after = build();
  assert.equal(after.category, 'cat_development_cli');
  assert.notEqual(after.sha256, before.sha256);
  assert.deepEqual(after.data, before.data);
});

test('"$schema" is left out of the data and of the fingerprint', () => {
  const list = loadValidList(FIXTURE);
  const before = buildPayload(list, { tags: readTags(), ...SOURCE }).entries[0];
  list.entries[0].data = { $schema: 'https://example.org/entry.schema.json', ...list.entries[0].data };
  const after = buildPayload(list, { tags: readTags(), ...SOURCE }).entries[0];
  assert.equal(after.sha256, before.sha256);
  assert.equal('$schema' in after.data, false);
});

test('iconSha256 is the SHA-256 of the icon file, and an entry without an icon has no such field', () => {
  const [alpha, ...others] = payload().entries;
  // Reference value from sha256sum.
  assert.equal(alpha.iconSha256, '79dd876a79437d8314a954e69c0a2d36f8abb017586d2b0bf0e3dfef940917ac');
  for (const entry of others) assert.equal('iconSha256' in entry, false, entry.slug);
});

test('an icon does not move the fingerprint of its entry', () => {
  const list = loadValidList(FIXTURE);
  const bare = buildPayload({ ...list, icons: [] }, { tags: readTags(), ...SOURCE }).entries[0];
  assert.deepEqual(Object.keys(bare), ['slug', 'sha256', 'category', 'data']);
  assert.equal(bare.sha256, payload().entries[0].sha256);
});

test('payload carries schema 1, the source and the list settings the catalog needs', () => {
  const body = payload();
  assert.equal(body.schema, 1);
  assert.equal(body.repository, SOURCE.repository);
  assert.equal(body.commit, SOURCE.commit);
  assert.deepEqual(body.list, { title: 'Awesome Sample', catalogCategory: 'cat_development' });
  assert.deepEqual(Object.keys(body), ['schema', 'repository', 'commit', 'list', 'tags', 'entries']);
});

test('payload lists every entry by slug with the category of its section', () => {
  const categories = Object.fromEntries(payload().entries.map((entry) => [entry.slug, entry.category]));
  assert.deepEqual(categories, {
    'alpha-tool': 'cat_development',
    'beta-service': 'cat_networking',
    'delta-lib': 'cat_development',
    'gamma-server': 'cat_networking',
    'omega-draft': 'cat_networking',
  });
});

test('payload tags are the used codes only, sorted, with their names', () => {
  const { tags } = payload();
  assert.deepEqual(Object.keys(tags), ['calendar', 'cookieless', 'czech', 'database', 'json', 'localization', 'mcp',
    'open-data', 'php', 'postgresql', 'privacy', 'slovak']);
  assert.equal(tags.postgresql, 'PostgreSQL');
});

test('two builds of the same list are byte for byte the same', () => {
  assert.equal(JSON.stringify(payload()), JSON.stringify(payload()));
});
