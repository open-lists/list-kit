import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkLongDescription, DESCRIPTION_MAX_BYTES } from '../lib/descriptions.mjs';
import { KIT_ROOT, loadList, readCategories, readTags } from '../lib/list.mjs';
import { validateList } from '../lib/validate.mjs';

const FIXTURE = join(KIT_ROOT, 'test', 'fixtures', 'awesome-sample');
const FILLER = 'Alpha reads a folder and converts every file in it. '.repeat(5);

const checkBytes = (bytes) => checkLongDescription({ size: bytes.length, bytes });
const check = (text) => checkBytes(Buffer.from(text));
const found = (text) => check(`${FILLER}\n\n${text}`).map(({ rule, line }) => `${rule}:${line}`);

function copyOfFixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'list-kit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  cpSync(FIXTURE, dir, { recursive: true });
  return dir;
}

const validate = (dir, options = {}) => validateList(loadList(dir), { tags: readTags(), categories: readCategories(), ...options });
const rules = (dir, options) => validate(dir, options).problems.map(({ file, rule }) => `${file} ${rule}`);

test('headings, lists, quotes, code and https links pass', () => {
  assert.deepEqual(found([
    '## What it does', '', '### On Windows', '', '- *one* and **two**', '1. `code`', '', '> a quote', '',
    '[link](https://example.org/a_(b)) and [another][ref]', '', '[ref]: https://example.org/', '', 'a < b && c > d', '---',
  ].join('\n')), []);
});

test('text-length: 200 to 6000 characters without the empty lines around the text', () => {
  const lengths = (count) => check(`\n\n${'č'.repeat(count)}\n`).map(({ rule }) => rule);
  assert.deepEqual([199, 200, 6000, 6001].map((count) => lengths(count).length), [1, 0, 0, 1]);
  assert.deepEqual(check('🦊'.repeat(6000)), [], 'characters outside the basic plane count once');
  const [problem, ...others] = checkLongDescription({ size: DESCRIPTION_MAX_BYTES + 1, bytes: Buffer.from(FILLER) });
  assert.equal(problem.rule, 'text-length');
  assert.deepEqual(others, []);
});

test('text-encoding: UTF-8 without a byte order mark', () => {
  assert.deepEqual(checkBytes(Buffer.from(`${FILLER}\xE9`, 'latin1')).map(({ rule }) => rule), ['text-encoding']);
  assert.deepEqual(check(`\uFEFF${FILLER}`).map(({ rule }) => rule), ['text-encoding']);
});

test('text-characters: invisible and control characters, but not line ends and tabs', () => {
  assert.deepEqual(found('soft\u00ADhyphen\nzero\u200Bwidth\nbell\u0007'), ['text-characters:3', 'text-characters:4', 'text-characters:5']);
  assert.deepEqual(found('one\r\n\ttwo\r\n'), []);
});

test('text-html: tags, comments and words in angle brackets, in code as well', () => {
  for (const line of ['<b>bold</b>', '</div>', '<!-- note -->', '<https://example.org/>', '`alpha <file>`', '<?php']) {
    assert.deepEqual(found(line), ['text-html:3'], line);
  }
  assert.deepEqual(found('```sh\nalpha --token <token>\n```'), ['text-html:4']);
});

test('text-heading: only ## and ###, and a # in code is no heading', () => {
  for (const line of ['# Alpha', '#### Detail', '###### Detail', '#']) assert.deepEqual(found(line), ['text-heading:3'], line);
  assert.deepEqual(found('Alpha\n====='), ['text-heading:4']);
  assert.deepEqual(found('```sh\n# install it first\nalpha init\n```\n\n#hashtag and C#'), []);
  assert.deepEqual(found('~~~\n```\n# still code\n~~~\n# heading'), ['text-heading:7']);
});

test('text-image and text-table: neither is shown by the catalog', () => {
  assert.deepEqual(found('![Alpha](https://example.org/a.png)'), ['text-image:3']);
  assert.deepEqual(found('| a | b |\n|---|:-:|\n| 1 | 2 |'), ['text-table:4']);
  assert.deepEqual(found('a | b'), []);
});

test('text-link: every target is a full https address', () => {
  for (const target of ['http://example.org/', 'javascript:alert(1)', 'mailto:a@example.org', '/docs', '#usage', '//example.org/', '']) {
    assert.deepEqual(found(`See [docs](${target}).`), ['text-link:3'], target);
  }
  assert.deepEqual(found('See [docs][d].\n\n[d]: docs/index.md'), ['text-link:5']);
  assert.deepEqual(found('Call `[docs](/docs)` from a template.'), []);
});

test('text-entry: a description without an entry', (t) => {
  const dir = copyOfFixture(t);
  writeFileSync(join(dir, 'descriptions', 'missing.md'), FILLER);
  assert.deepEqual(rules(dir), ['descriptions/missing.md text-entry']);
  assert.equal(validate(dir).descriptions.length, 2);
});

test('stray-file: other names, formats and links in descriptions/', (t) => {
  const dir = copyOfFixture(t);
  writeFileSync(join(dir, 'descriptions', 'alpha-tool.txt'), FILLER);
  assert.deepEqual(rules(dir), ['descriptions/alpha-tool.txt stray-file']);
  try {
    symlinkSync(join(dir, 'list.json'), join(dir, 'descriptions', 'alpha-tool.md'));
  } catch (error) {
    if (error.code === 'EPERM') return t.skip('symbolic links need a privilege on this system');
    throw error;
  }
  assert.deepEqual(rules(dir), ['descriptions/alpha-tool.md stray-file', 'descriptions/alpha-tool.txt stray-file']);
});

test('an outside contributor may add a description, which counts together with its entry', (t) => {
  const dir = copyOfFixture(t);
  writeFileSync(join(dir, 'descriptions', 'alpha-tool.md'), FILLER);
  const outside = (...changed) => rules(dir, { changed, outsideContributor: true });
  assert.deepEqual(outside('descriptions/alpha-tool.md'), []);
  assert.deepEqual(outside('entries/alpha-tool.json', 'descriptions/alpha-tool.md', 'icons/alpha-tool.png',
    'descriptions/beta-service.md', 'entries/gamma-server.json'), []);
  assert.deepEqual(outside('descriptions/alpha-tool.md', 'descriptions/beta-service.md', 'entries/gamma-server.json', 'entries/delta-lib.json'),
    ['entries/delta-lib.json pr-size']);
  assert.deepEqual(outside('descriptions/nested/alpha-tool.md'), ['descriptions/nested/alpha-tool.md pr-scope']);
});

test('changed mode checks the description when its entry was deleted', (t) => {
  const dir = copyOfFixture(t);
  rmSync(join(dir, 'entries', 'beta-service.json'));
  assert.ok(rules(dir, { changed: ['entries/beta-service.json'] }).includes('descriptions/beta-service.md text-entry'));
});
