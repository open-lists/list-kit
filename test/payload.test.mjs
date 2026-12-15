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

test('alsoIn travels next to the category, moves the fingerprint and is left out of the data', () => {
  const list = loadValidList(FIXTURE);
  const build = () => buildPayload(list, { tags: readTags(), ...SOURCE }).entries[0];
  const before = build();
  assert.equal('alsoIn' in before, false);
  list.entries[0].data = { ...list.entries[0].data, alsoIn: ['cat_system_tools_files', 'cat_analytics'] };
  const after = build();
  assert.deepEqual(after.alsoIn, ['cat_system_tools_files', 'cat_analytics']);
  assert.deepEqual(after.data, before.data);
  // Reference value computed outside Node, like the one of the alpha-tool fixture above, with "alsoIn" as a third key.
  assert.equal(after.sha256, '78d67e8b456da56eb8e7fbc848907f9c9c6009c983f3759b708a6a6a0770d0d0');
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
  assert.deepEqual(Object.keys(bare), ['slug', 'sha256', 'images', 'category', 'data']);
  assert.equal(bare.sha256, payload().entries[0].sha256);
});

test('the long description travels as body and moves the fingerprint', () => {
  const [alpha, beta, ...others] = payload().entries;
  assert.match(beta.body, /^Beta Service keeps copies[^]+beta init --token TOKEN\n```$/);
  // Reference value computed outside Node like the one above, with "body" next to "category" and "data".
  assert.equal(beta.sha256, 'a804e165d97995a93c030c4d2554b08087f7f1a3280ede1e952b32f499df033f');
  for (const entry of [alpha, ...others]) assert.equal('body' in entry, false, entry.slug);

  const list = loadValidList(FIXTURE);
  const build = () => buildPayload(list, { tags: readTags(), ...SOURCE }).entries[1];
  const text = list.descriptions[0].bytes.toString('utf8');
  list.descriptions[0].bytes = Buffer.from(`\r\n${text.replaceAll('\n', '\r\n')}\r\n`);
  assert.deepEqual(build(), beta, 'line ends and empty lines around the text do not matter');
  list.descriptions[0].bytes = Buffer.from(text.replace('copies', 'backups'));
  assert.notEqual(build().sha256, beta.sha256);
});

test('images keep the order of the entry file and carry the hash of each file and its text', () => {
  const [alpha, beta, ...others] = payload().entries;
  // Reference values from sha256sum.
  assert.deepEqual(alpha.images, [
    { file: 'conversion-report.jpg', sha256: '65153f1e4c993a0227e8033e19ecb217d7e45a5ed51aaa40bbe23b6df63b31d7', alt: 'Report of a finished conversion' },
    { file: '1.png', sha256: '906cd078567b4b9eea82a7366537d5b2f1911f2bb618f6528f1a89a02817c388', alt: 'Terminal window with the list of converted files' },
  ]);
  assert.equal(beta.images[0].sha256, '7abdc4135bcd89414af7d985f235071d3ea24159719ab6230709811bc129f606');
  for (const entry of others) assert.equal('images' in entry, false, entry.slug);
});

test('a description by language travels as it is written', () => {
  const list = loadValidList(FIXTURE);
  const alt = { en: 'Report of a finished conversion', cs: 'Zpráva o dokončeném převodu' };
  list.entries[0].data.images[0].alt = alt;
  const [alpha] = buildPayload(list, { tags: readTags(), ...SOURCE }).entries;
  assert.deepEqual(alpha.images[0].alt, alt);
  assert.equal(alpha.sha256, payload().entries[0].sha256);
});

test('images stay out of the data and of the fingerprint', () => {
  const list = loadValidList(FIXTURE);
  const before = payload().entries[0];
  assert.equal('images' in before.data, false);
  delete list.entries[0].data.images;
  const after = buildPayload(list, { tags: readTags(), ...SOURCE }).entries[0];
  assert.equal(after.sha256, before.sha256);
  assert.equal('images' in after, false);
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
  assert.deepEqual(Object.keys(tags), ['calendar', 'cookieless', 'czech', 'database', 'json', 'localization',
    'open-data', 'php', 'postgresql', 'privacy', 'slovak']);
  assert.equal(tags.postgresql, 'PostgreSQL');
});

test('a code missing from data/tags.json gets a name made of the code, a known code keeps its name', () => {
  const list = loadValidList(FIXTURE);
  list.entries[0].data = { ...list.entries[0].data, tags: ['json', 'home-automation', 'cobol', 'web3'] };
  const { tags } = buildPayload(list, { tags: readTags(), ...SOURCE });
  assert.equal(tags['home-automation'], 'Home automation');
  assert.equal(tags.cobol, 'Cobol');
  assert.equal(tags.web3, 'Web3');
  assert.equal(tags.json, 'JSON');
});

test('two builds of the same list are byte for byte the same', () => {
  assert.equal(JSON.stringify(payload()), JSON.stringify(payload()));
});
