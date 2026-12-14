import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { crc32, deflateSync } from 'node:zlib';
import { readPng } from '../lib/formats.mjs';
import { checkIcon, ICON_MAX_BYTES } from '../lib/icons.mjs';
import { loadList } from '../lib/list.mjs';
import { validateList } from '../lib/validate.mjs';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);

function chunk(type, data = Buffer.alloc(0)) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const bytes = Buffer.alloc(body.length + 8);
  bytes.writeUInt32BE(data.length, 0);
  body.copy(bytes, 4);
  bytes.writeUInt32BE(crc32(body), body.length + 4);
  return bytes;
}

function header(width, height = width) {
  const data = Buffer.alloc(13);
  data.writeUInt32BE(width, 0);
  data.writeUInt32BE(height, 4);
  data[8] = 8; // bits per sample; the zero colour type after it is greyscale
  return chunk('IHDR', data);
}

const IDAT = chunk('IDAT', deflateSync(Buffer.alloc(16)));
const IEND = chunk('IEND');
const image = (...chunks) => Buffer.concat([SIGNATURE, ...chunks]);
const icon = (width, height) => image(header(width, height), IDAT, IEND);
/** A valid icon of exactly `size` bytes, filled up with a private ancillary chunk. */
function iconOfSize(size, side = 256) {
  const bare = icon(side).length;
  return image(header(side), chunk('paDd', Buffer.alloc(size - bare - 12)), IDAT, IEND);
}

const check = (bytes) => checkIcon({ size: bytes.length, bytes });
const rules = (bytes) => check(bytes).map((found) => found.rule);

const ENTRY = {
  name: 'Alpha Tool',
  url: 'https://alpha.example.org/',
  description: 'Command-line tool that converts CSV files to JSON.',
  kind: 'software',
  section: 'tools',
  tags: ['json', 'php'],
};
const SETTINGS = {
  title: 'Awesome Sample',
  tagline: 'Sample projects used by the tests.',
  requiresOpenSource: false,
  catalogCategory: 'cat_development',
  sections: [{ id: 'tools', title: 'Tools' }],
};

/** Writes a list with the given entry slugs and icon files (name -> bytes) to a temporary folder. */
function listOnDisk(t, slugs, icons = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'list-kit-icons-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'entries'));
  mkdirSync(join(dir, 'icons'));
  writeFileSync(join(dir, 'list.json'), JSON.stringify(SETTINGS));
  for (const slug of slugs) {
    writeFileSync(join(dir, 'entries', `${slug}.json`), JSON.stringify({ ...ENTRY, url: `https://${slug}.example.org/` }));
  }
  for (const [name, bytes] of Object.entries(icons)) writeFileSync(join(dir, 'icons', name), bytes);
  return dir;
}

const validate = (dir, options = {}) => validateList(loadList(dir), { tags: { json: 'JSON', php: 'PHP' }, categories: { cat_development: 'Development' }, ...options });
const located = (dir, options) => validate(dir, options).problems.map((problem) => [problem.file, problem.rule]);

/** Creates a symbolic link, or skips the test on a Windows account that may not create one. */
function link(t, target, path) {
  try {
    symlinkSync(target, path);
    return true;
  } catch (error) {
    if (error.code !== 'EPERM') throw error;
    t.skip('this account may not create symbolic links');
    return false;
  }
}

test('icon-dimensions: a square with a side of 128 to 512 px', () => {
  for (const side of [128, 300, 512]) assert.deepEqual(rules(icon(side)), [], String(side));
  for (const [width, height] of [[127], [513], [0], [256, 128], [128, 256], [0xFFFFFFFF]]) {
    assert.deepEqual(rules(icon(width, height)), ['icon-dimensions'], `${width} x ${height ?? width}`);
  }
  assert.match(check(icon(64))[0].message, /64 x 64 px; the smallest allowed side is 128 px/);
  assert.match(check(icon(1024))[0].message, /1024 x 1024 px; the largest allowed side is 512 px/);
  assert.match(check(icon(256, 128))[0].message, /256 x 128 px, which is not a square/);
});

test('icon-bytes: at most 102400 bytes', () => {
  assert.equal(ICON_MAX_BYTES, 102_400);
  assert.deepEqual(rules(iconOfSize(102_400)), []);
  const [found] = check(iconOfSize(102_401));
  assert.equal(found.rule, 'icon-bytes');
  assert.match(found.message, /102401 bytes; the limit is 102400/);
});

test('icon-animated: an acTL chunk', () => {
  const animated = image(header(256), chunk('acTL', Buffer.alloc(8)), IDAT, IEND);
  assert.deepEqual(rules(animated), ['icon-animated']);
});

test('icon-format: every way a file can fail to be one complete PNG', () => {
  const good = icon(256);
  const flipped = Buffer.from(good);
  flipped[8 + 25 + 10] ^= 0xFF;
  const hugeLength = Buffer.from(good);
  hugeLength.writeUInt32BE(0xFFFFFFFF, 8 + 25);
  for (const [name, bytes, defect] of [
    ['empty file', Buffer.alloc(0), /no PNG signature/],
    ['JPEG', Buffer.from('ffd8ffe000104a46494600010100000100010000', 'hex'), /no PNG signature/],
    ['SVG', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), /no PNG signature/],
    ['Git LFS pointer', Buffer.from('version https://git-lfs.github.com/spec/v1\n'), /no PNG signature/],
    ['line endings converted to LF', Buffer.from(good.toString('latin1').replace('\r\n', '\n'), 'latin1'), /no PNG signature/],
    ['signature only', SIGNATURE, /without an IEND chunk/],
    ['no IEND', image(header(256), IDAT), /without an IEND chunk/],
    ['cut off inside a chunk', good.subarray(0, 8 + 25 + 14), /IDAT chunk is cut off/],
    ['chunk length past the end of the file', hugeLength, /IDAT chunk is cut off/],
    ['wrong checksum', flipped, /checksum of its IDAT chunk is wrong/],
    ['chunk type with a byte that is not a letter', image(header(256), chunk('ID\n:'), IDAT, IEND), /no valid chunk at byte 33/],
    ['another chunk before IHDR', image(chunk('CgBI', Buffer.alloc(4)), header(256), IDAT, IEND), /exactly one IHDR/],
    ['two IHDR chunks', image(header(256), header(256), IDAT, IEND), /exactly one IHDR/],
    ['short IHDR', image(chunk('IHDR', Buffer.alloc(4)), IDAT, IEND), /exactly one IHDR/],
    ['no image data', image(header(256), IEND), /no IDAT chunk/],
    ['a ZIP archive behind the image', Buffer.concat([good, Buffer.from('PK\x03\x04')]), /4 more bytes after its IEND/],
  ]) {
    assert.match(readPng(bytes).defect ?? '', defect, name);
    assert.deepEqual(rules(bytes), ['icon-format'], name);
  }
});

test('icons: every problem is an error on the icon file with a message and a fix', (t) => {
  const dir = listOnDisk(t, ['alpha'], { 'alpha.png': iconOfSize(102_401, 64), 'beta.png': Buffer.from('no image') });
  const { problems } = validate(dir);
  assert.deepEqual(problems.map((problem) => [problem.file, problem.rule]), [
    ['icons/alpha.png', 'icon-bytes'], ['icons/alpha.png', 'icon-dimensions'],
    ['icons/beta.png', 'icon-entry'], ['icons/beta.png', 'icon-format'],
  ]);
  for (const problem of problems) {
    assert.equal(problem.level, 'error');
    assert.equal(problem.line, 1);
    assert.ok(problem.message.length > 10 && problem.fix.length > 10, problem.rule);
  }
});

test('loadList: the hash covers the whole file, and a file over the limit is read only in part', (t) => {
  const huge = Buffer.concat([icon(256), Buffer.alloc(5_000_000)]);
  const dir = listOnDisk(t, ['alpha', 'beta', 'gamma'], {
    'alpha.png': Buffer.from('abc'), 'beta.png': huge, 'gamma.png': Buffer.concat([Buffer.from('GIF89a'), huge]),
  });
  const [alpha, beta, gamma] = loadList(dir).icons;
  // SHA-256 of "abc" from FIPS 180-2, appendix B.1.
  assert.equal(alpha.sha256, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(beta.size, huge.length);
  assert.equal(beta.bytes.length, ICON_MAX_BYTES);
  assert.equal(beta.sha256, null);
  assert.deepEqual(checkIcon(beta).map((found) => found.rule), ['icon-bytes']);
  assert.deepEqual(checkIcon(gamma).map((found) => found.rule), ['icon-bytes', 'icon-format']);
});

test('icons are optional, and so is the folder', (t) => {
  const dir = listOnDisk(t, ['alpha']);
  assert.deepEqual(validate(dir).problems, []);
  rmSync(join(dir, 'icons'), { recursive: true });
  assert.deepEqual(validate(dir).problems, []);
});

test('stray-file: anything in icons/ that is not <slug>.png', (t) => {
  const dir = listOnDisk(t, ['alpha'], {
    '.gitkeep': '', 'alpha.png': icon(256), 'alpha.PNG.txt': '', 'alpha.svg': '<svg/>', 'LICENSE': '',
  });
  mkdirSync(join(dir, 'icons', 'folder.png'));
  writeFileSync(join(dir, 'icons', 'folder.png', 'alpha.png'), icon(256));
  assert.deepEqual(located(dir), [
    ['icons/LICENSE', 'stray-file'], ['icons/alpha.PNG.txt', 'stray-file'],
    ['icons/alpha.svg', 'stray-file'], ['icons/folder.png', 'stray-file'],
  ]);
  assert.match(validate(dir).problems[0].fix, /only regular <slug>\.png files/);
  assert.deepEqual(located(dir, { changed: ['icons/alpha.png'] }), []);
  assert.deepEqual(located(dir, { changed: ['icons/alpha.svg'] }), [['icons/alpha.svg', 'stray-file']]);
});

test('symbolic links are never followed, neither for a file nor for the folder', (t) => {
  const dir = listOnDisk(t, ['alpha', 'beta'], { 'beta.png': icon(256) });
  if (!link(t, join(dir, 'icons', 'beta.png'), join(dir, 'icons', 'alpha.png'))) return;
  link(t, join(dir, 'entries', 'beta.json'), join(dir, 'entries', 'gamma.json'));
  const expected = [['entries/gamma.json', 'stray-file'], ['icons/alpha.png', 'stray-file']];
  assert.deepEqual(located(dir), expected);
  assert.deepEqual(loadList(dir).icons.map((found) => found.slug), ['beta']);
  const changed = ['entries/gamma.json', 'icons/alpha.png'];
  assert.deepEqual(located(dir, { changed }), expected);
  assert.deepEqual(located(dir, { changed, outsideContributor: true }), expected);

  const other = listOnDisk(t, ['alpha']);
  rmSync(join(other, 'icons'), { recursive: true });
  link(t, join(dir, 'icons'), join(other, 'icons'));
  assert.deepEqual(located(other), [['icons', 'stray-file']]);
  assert.deepEqual(located(other, { changed: ['icons'], outsideContributor: true }), [['icons', 'pr-scope']]);
});

test('changed mode checks the icons of changed slugs only', (t) => {
  const dir = listOnDisk(t, ['alpha', 'beta'], { 'alpha.png': icon(256), 'beta.png': icon(64) });
  const result = validate(dir, { changed: ['icons/alpha.png'] });
  assert.deepEqual(result.problems, []);
  assert.deepEqual(result.targets, []);
  assert.deepEqual(result.icons.map((found) => found.file), ['icons/alpha.png']);
  assert.deepEqual(located(dir, { changed: ['icons/beta.png'] }), [['icons/beta.png', 'icon-dimensions']]);
  assert.deepEqual(located(dir, { changed: ['icons/removed.png'], outsideContributor: true }), []);
});

test('icon-entry: deleting an entry without its icon is reported on the icon', (t) => {
  const dir = listOnDisk(t, ['alpha'], { 'alpha.png': icon(256), 'beta.png': icon(256) });
  assert.deepEqual(located(dir), [['icons/beta.png', 'icon-entry']]);
  assert.deepEqual(located(dir, { changed: ['entries/beta.json'], outsideContributor: true }), [['icons/beta.png', 'icon-entry']]);
  assert.deepEqual(located(dir, { changed: ['entries/alpha.json'] }), []);
});

test('pr-scope: an outside contributor may change icons/<slug>.png and nothing else in icons/', (t) => {
  const dir = listOnDisk(t, ['alpha'], { 'alpha.png': icon(256) });
  const outsideContributor = true;
  assert.deepEqual(located(dir, { changed: ['entries/alpha.json', 'icons/alpha.png'], outsideContributor }), []);
  for (const path of ['icons/alpha.svg', 'icons/alpha.PNG', 'icons/alpha.png.js', 'icons/nested/alpha.png', 'icons/.gitkeep',
    'icons\\alpha.png', 'Icons/alpha.png', './icons/alpha.png', 'alpha.png', 'entries/alpha.png', 'icons/alpha.json',
    'entries/alpha.json\nicons/alpha.png']) {
    assert.deepEqual(located(dir, { changed: ['icons/alpha.png', path], outsideContributor }), [[path, 'pr-scope']], path);
  }
});

test('pr-size: an entry and its icon count as one, icons alone count too', (t) => {
  const slugs = ['a', 'b', 'c', 'd'];
  const dir = listOnDisk(t, slugs, Object.fromEntries(slugs.map((slug) => [`${slug}.png`, icon(256)])));
  const outside = (changed) => located(dir, { changed, outsideContributor: true });
  const both = (slug) => [`entries/${slug}.json`, `icons/${slug}.png`];
  assert.deepEqual(outside(['a', 'b', 'c'].flatMap(both)), []);
  assert.deepEqual(outside([...['a', 'b', 'c'].flatMap(both), 'icons/d.png']), [['icons/d.png', 'pr-size']]);
  assert.deepEqual(outside(slugs.map((slug) => `icons/${slug}.png`)), [['icons/d.png', 'pr-size']]);
  assert.deepEqual(located(dir, { changed: slugs.flatMap(both) }), []);
});
