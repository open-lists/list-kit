import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { crc32, deflateSync } from 'node:zlib';
import { detectFormat } from '../lib/formats.mjs';
import { checkImage, IMAGE_MAX_BYTES } from '../lib/images.mjs';
import { KIT_ROOT, loadList, readCategories, readTags } from '../lib/list.mjs';
import { validateList } from '../lib/validate.mjs';

const FIXTURE = join(KIT_ROOT, 'test', 'fixtures', 'awesome-sample');
const ascii = (text) => Buffer.from(text, 'latin1');

function pngChunk(type, data = Buffer.alloc(0)) {
  const body = Buffer.concat([ascii(type), data]);
  const bytes = Buffer.alloc(body.length + 8);
  bytes.writeUInt32BE(data.length, 0);
  body.copy(bytes, 4);
  bytes.writeUInt32BE(crc32(body), body.length + 4);
  return bytes;
}

function png(width, height, ...extra) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bits per sample; the zero colour type after it is greyscale
  return Buffer.concat([ascii('\x89PNG\r\n\x1a\n'), pngChunk('IHDR', header), ...extra,
    pngChunk('IDAT', deflateSync(Buffer.alloc(16))), pngChunk('IEND')]);
}

function segment(marker, data) {
  const head = Buffer.from([0xFF, marker, 0, 0]);
  head.writeUInt16BE(data.length + 2, 2);
  return Buffer.concat([head, data]);
}

const JFIF = segment(0xE0, ascii('JFIF\0\x01\x01\0\0\x01\0\x01\0\0'));
const SCAN = Buffer.concat([segment(0xDA, Buffer.from([1, 1, 0, 0, 63, 0])), Buffer.from([0x12, 0xFF, 0x00, 0xFF, 0xD0, 0x34])]);
const EOI = Buffer.from([0xFF, 0xD9]);

function frame(width, height, marker = 0xC0) {
  const data = Buffer.from([8, 0, 0, 0, 0, 1, 1, 0x11, 0]);
  data.writeUInt16BE(height, 1);
  data.writeUInt16BE(width, 3);
  return segment(marker, data);
}

const jpegOf = (...parts) => Buffer.concat([Buffer.from([0xFF, 0xD8]), ...parts]);
const jpeg = (width, height, ...extra) => jpegOf(JFIF, ...extra, frame(width, height), SCAN, EOI);

function riffChunk(type, data) {
  const head = Buffer.alloc(8);
  head.write(type, 'latin1');
  head.writeUInt32LE(data.length, 4);
  return Buffer.concat([head, data, Buffer.alloc(data.length % 2)]);
}

function riff(...chunks) {
  const body = Buffer.concat([ascii('WEBP'), ...chunks]);
  const head = Buffer.alloc(8);
  head.write('RIFF', 'latin1');
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}

function lossy(width, height) {
  const data = Buffer.alloc(11);
  data.write('9d012a', 3, 'hex');
  data.writeUInt16LE(width, 6);
  data.writeUInt16LE(height, 8);
  return riffChunk('VP8 ', data);
}

function lossless(width, height) {
  const data = Buffer.alloc(6);
  data[0] = 0x2F;
  data.writeUInt32LE(((width - 1) | ((height - 1) << 14)) >>> 0, 1);
  return riffChunk('VP8L', data);
}

function extended(width, height) {
  const data = Buffer.alloc(10);
  data.writeUIntLE(width - 1, 4, 3);
  data.writeUIntLE(height - 1, 7, 3);
  return riffChunk('VP8X', data);
}

const check = (name, bytes) => checkImage({ name, size: bytes.length, bytes });
const rules = (name, bytes) => check(name, bytes).map((found) => found.rule);

/** Copy of the fixture list, in which `change(dir)` was applied. */
function copyOfFixture(t, change = () => {}) {
  const dir = mkdtempSync(join(tmpdir(), 'list-kit-images-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  cpSync(FIXTURE, dir, { recursive: true });
  change(dir);
  return dir;
}

function editEntry(dir, slug, edit) {
  const path = join(dir, 'entries', `${slug}.json`);
  const data = JSON.parse(readFileSync(path, 'utf8'));
  edit(data);
  writeFileSync(path, JSON.stringify(data, null, 2));
}

const validate = (dir, options = {}) =>
  validateList(loadList(dir), { tags: readTags(), categories: readCategories(), ...options });
const located = (dir, options) => validate(dir, options).problems.map((problem) => [problem.file, problem.rule]);

test('a still PNG, JPEG or WebP with sides of 320 to 3840 px passes', () => {
  for (const [name, bytes] of [
    ['1.png', png(320, 3840)], ['1.jpg', jpeg(3840, 320)], ['1.webp', riff(lossy(640, 480))],
    ['1.webp', riff(lossless(1600, 900))], ['1.webp', riff(extended(640, 480), riffChunk('ICCP', Buffer.alloc(3)), lossy(640, 480))],
    ['1.jpg', jpegOf(JFIF, frame(640, 480, 0xC2), SCAN, SCAN, EOI)],
    ['1.jpg', jpegOf(segment(0xE2, ascii('ICC_PROFILE\0\x01\x01')), segment(0xEE, ascii('Adobe\0')), Buffer.from([0xFF]), frame(640, 480), SCAN, EOI)],
  ]) {
    assert.deepEqual(check(name, bytes), [], name);
  }
});

test('image-dimensions: each side on its own, in every format', () => {
  for (const [width, height] of [[319, 640], [640, 319], [3841, 640], [640, 3841]]) {
    assert.deepEqual(rules('1.png', png(width, height)), ['image-dimensions'], `PNG ${width} x ${height}`);
    assert.deepEqual(rules('1.jpg', jpeg(width, height)), ['image-dimensions'], `JPEG ${width} x ${height}`);
    assert.deepEqual(rules('1.webp', riff(lossy(width, height))), ['image-dimensions'], `lossy WebP ${width} x ${height}`);
    assert.deepEqual(rules('1.webp', riff(lossless(width, height))), ['image-dimensions'], `lossless WebP ${width} x ${height}`);
  }
  assert.match(check('1.png', png(200, 100))[0].message, /200 x 100 px; each side must have 320 to 3840 px/);
});

test('image-bytes: at most 1048576 bytes, and a larger file is judged by its header only', () => {
  assert.equal(IMAGE_MAX_BYTES, 1_048_576);
  const bare = png(640, 480).length;
  const filled = (size) => png(640, 480, pngChunk('paDd', Buffer.alloc(size - bare - 12)));
  assert.deepEqual(rules('1.png', filled(IMAGE_MAX_BYTES)), []);
  const big = filled(IMAGE_MAX_BYTES + 1);
  const found = checkImage({ name: '1.png', size: big.length, bytes: big.subarray(0, IMAGE_MAX_BYTES) });
  assert.deepEqual(found.map(({ rule }) => rule), ['image-bytes']);
});

test('image-animated: APNG and animated WebP', () => {
  assert.deepEqual(rules('1.png', png(640, 480, pngChunk('acTL', Buffer.alloc(8)))), ['image-animated']);
  const animation = riff(extended(640, 480), riffChunk('ANIM', Buffer.alloc(6)), riffChunk('ANMF', Buffer.alloc(16)));
  assert.deepEqual(rules('1.webp', animation), ['image-animated']);
});

test('image-metadata: EXIF, XMP, IPTC, comments and text in every format', () => {
  for (const [name, bytes, kind] of [
    ['1.png', png(640, 480, pngChunk('eXIf', ascii('MM\0*'))), 'eXIf'],
    ['1.png', png(640, 480, pngChunk('tEXt', ascii('Author\0Somebody'))), 'tEXt'],
    ['1.png', png(640, 480, pngChunk('iTXt', ascii('XML:com.adobe.xmp\0'))), 'iTXt'],
    ['1.png', png(640, 480, pngChunk('zTXt', ascii('Comment\0'))), 'zTXt'],
    ['1.jpg', jpeg(640, 480, segment(0xE1, ascii('Exif\0\0MM\0*'))), 'EXIF'],
    ['1.jpg', jpeg(640, 480, segment(0xE1, ascii('http://ns.adobe.com/xap/1.0/\0<x/>'))), 'XMP'],
    ['1.jpg', jpeg(640, 480, segment(0xED, ascii('Photoshop 3.0\0'))), 'APP13'],
    ['1.jpg', jpeg(640, 480, segment(0xFE, ascii('made by somebody'))), 'COM'],
    ['1.jpg', jpeg(640, 480, segment(0xE2, ascii('MPF\0'))), 'APP2'],
    ['1.webp', riff(extended(640, 480), lossy(640, 480), riffChunk('EXIF', ascii('MM\0*'))), 'EXIF'],
    ['1.webp', riff(extended(640, 480), lossy(640, 480), riffChunk('XMP ', ascii('<x/>'))), 'XMP'],
  ]) {
    const found = check(name, bytes);
    assert.deepEqual(found.map(({ rule }) => rule), ['image-metadata'], kind);
    assert.match(found[0].message, new RegExp(`metadata: ${kind}\\.`));
  }
});

test('image-format: other formats and a name that does not match the content', () => {
  for (const bytes of [Buffer.alloc(0), ascii('GIF89a'), ascii('<svg/>'), ascii('RIFF\0\0\0\0WAVE'), ascii('<?php')]) {
    assert.deepEqual(rules('1.png', bytes), ['image-format'], bytes.toString('latin1'));
  }
  const [found] = check('1.png', jpeg(640, 480));
  assert.equal(found.rule, 'image-format');
  assert.match(found.message, /is a JPEG image, but its name says otherwise/);
  assert.match(found.fix, /"\.jpg"/);
});

test('image-format: damaged files', () => {
  const photo = jpeg(640, 480);
  const web = riff(lossy(640, 480));
  const wrongSize = Buffer.from(web);
  wrongSize.writeUInt32LE(web.length, 4);
  for (const [label, name, bytes, defect] of [
    ['PNG cut off', '1.png', png(640, 480).subarray(0, 60), /IDAT chunk is cut off|without an IEND/],
    ['JPEG without its end', '1.jpg', photo.subarray(0, -2), /without an end marker/],
    ['JPEG cut off in a segment', '1.jpg', photo.subarray(0, 12), /cut off/],
    ['JPEG with an archive behind it', '1.jpg', Buffer.concat([photo, ascii('PK\x03\x04')]), /4 more bytes after its end marker/],
    ['JPEG without a frame', '1.jpg', jpegOf(JFIF, SCAN, EOI), /no image data/],
    ['JPEG with two frames', '1.jpg', jpegOf(frame(640, 480), frame(640, 480), SCAN, EOI), /exactly one frame header/],
    ['JPEG with text between segments', '1.jpg', jpegOf(JFIF, ascii('text'), frame(640, 480), SCAN, EOI), /no valid segment at byte 20/],
    ['WebP cut off', '1.webp', web.subarray(0, -2), /chunk is cut off/],
    ['WebP with an archive behind it', '1.webp', Buffer.concat([web, ascii('PK\x03\x04')]), /cut off/],
    ['WebP with a wrong RIFF size', '1.webp', wrongSize, /does not match its RIFF header/],
    ['WebP without an image', '1.webp', riff(extended(640, 480)), /no image data/],
    ['WebP whose header lies about its size', '1.webp', riff(extended(640, 480), lossy(9000, 9000)), /other dimensions/],
    ['WebP with a broken bitstream', '1.webp', riff(riffChunk('VP8 ', Buffer.alloc(12))), /one readable image/],
  ]) {
    assert.match(detectFormat(bytes).read(bytes).defect ?? '', defect, label);
    assert.ok(rules(name, bytes).includes('image-format'), label);
  }
});

test('images of the fixture list pass, and their number is returned', (t) => {
  const { problems, images } = validate(copyOfFixture(t));
  assert.deepEqual(problems, []);
  assert.deepEqual(images.map((image) => image.file),
    ['images/alpha-tool/1.png', 'images/alpha-tool/conversion-report.jpg', 'images/beta-service/1.webp']);
});

test('image-file: a file without a record, a record without a file, a record listed twice', (t) => {
  const dir = copyOfFixture(t, (path) => {
    writeFileSync(join(path, 'images', 'alpha-tool', '2.png'), png(640, 480));
    rmSync(join(path, 'images', 'beta-service', '1.webp'));
    editEntry(path, 'alpha-tool', (data) => data.images.push({ ...data.images[0], alt: 'The same report once more' }));
  });
  const { problems } = validate(dir);
  assert.deepEqual(problems.map((problem) => [problem.file, problem.rule]), [
    ['images/alpha-tool/2.png', 'image-file'], ['entries/alpha-tool.json', 'image-file'], ['entries/beta-service.json', 'image-file'],
  ]);
  assert.match(problems[0].fix, /\{ "file": "2\.png", "alt": "\.\.\." \}/);
  assert.match(problems[1].message, /"conversion-report\.jpg" more than once/);
  assert.match(problems[2].message, /images\/beta-service\/1\.webp does not exist/);
  assert.ok(problems[2].line > 1);
});

test('image-file: two files of one entry with the same content, which the catalog would show once', (t) => {
  const dir = copyOfFixture(t, (path) => {
    cpSync(join(path, 'images', 'beta-service', '1.webp'), join(path, 'images', 'beta-service', '2.webp'));
    editEntry(path, 'beta-service', (data) => data.images.push({ file: '2.webp', alt: 'The same chart under another name' }));
    cpSync(join(path, 'images', 'beta-service', '1.webp'), join(path, 'images', 'alpha-tool', '3.webp'));
    editEntry(path, 'alpha-tool', (data) => data.images.push({ file: '3.webp', alt: 'Chart shared with another entry' }));
  });
  const { problems } = validate(dir);
  assert.deepEqual(problems.map((problem) => [problem.file, problem.rule]), [['images/beta-service/2.webp', 'image-file']]);
  assert.match(problems[0].message, /same content as images\/beta-service\/1\.webp/);
});

test('image-entry: a folder without an entry', (t) => {
  const dir = copyOfFixture(t, (path) => {
    rmSync(join(path, 'entries', 'beta-service.json'));
    rmSync(join(path, 'descriptions', 'beta-service.md'));
  });
  assert.deepEqual(located(dir), [['images/beta-service/1.webp', 'image-entry']]);
});

test('schema: "images" holds 1 to 6 records with a file name and a text of 10 to 200 characters', (t) => {
  const record = { file: '1.webp', alt: 'Chart of page views in the last 30 days' };
  for (const images of [
    [], {}, ['1.webp'], [{ file: '1.webp' }], [{ ...record, title: 'Chart' }], [{ ...record, alt: 'Chart' }],
    [{ ...record, alt: 'a'.repeat(201) }], Array.from({ length: 7 }, (_, index) => ({ ...record, file: `${index}.webp` })),
    ...['1.gif', '1.jpeg', 'A.webp', 'a b.webp', '../1.webp', 'x/1.webp', `${'a'.repeat(41)}.webp`, '.webp'].map((file) => [{ ...record, file }]),
  ]) {
    const dir = copyOfFixture(t, (path) => editEntry(path, 'beta-service', (data) => { data.images = images; }));
    assert.ok(located(dir).some(([file, rule]) => file === 'entries/beta-service.json' && rule === 'schema'), JSON.stringify(images));
  }
});

test('schema: "alt" is a text or an object with English and optionally Czech and Slovak', (t) => {
  const [en, cs, sk] = ['Chart of page views in the last 30 days', 'Graf zobrazení stránek za posledních 30 dní', 'Graf zobrazení stránok za posledných 30 dní'];
  const check = (alt) => located(copyOfFixture(t, (path) => editEntry(path, 'beta-service', (data) => { data.images[0].alt = alt; })));
  for (const alt of [en, { en }, { en, cs }, { cs, en, sk }]) assert.deepEqual(check(alt), [], JSON.stringify(alt));
  for (const alt of [{}, { cs, sk }, { en, de: 'Diagramm der Seitenaufrufe' }, { en, cs: 'Graf' }, { en, cs: 'a'.repeat(201) }, { en, cs: null }, [en], null]) {
    assert.deepEqual(check(alt), [['entries/beta-service.json', 'schema']], JSON.stringify(alt));
  }
});

test('image-alt: every language is one line of plain text', (t) => {
  const dir = copyOfFixture(t, (path) => editEntry(path, 'beta-service', (data) => {
    data.images[0].alt = { en: 'Chart of page views', cs: 'Graf zobrazení\nstránek', sk: ' Graf zobrazení stránok' };
  }));
  const { problems } = validate(dir);
  assert.deepEqual(problems.map((problem) => problem.rule), ['image-alt', 'image-alt']);
  assert.match(problems[0].message, /"alt\.cs" of "1\.webp"/);
});

test('image-alt: one line of plain text', (t) => {
  for (const alt of ['Chart of\npage views', ' Chart of page views', 'Chart from https://example.org/', 'Chart of page views \u{1F4C8}',
    'Chart of\u200B page views', 'Chart of\u0085page views', 'Chart of \u202Epage views']) {
    const dir = copyOfFixture(t, (path) => editEntry(path, 'beta-service', (data) => { data.images[0].alt = alt; }));
    assert.deepEqual(located(dir), [['entries/beta-service.json', 'image-alt']], alt);
  }
});

test('stray-file: wrong names, subfolders and files outside the folder of an entry', (t) => {
  const dir = copyOfFixture(t, (path) => {
    writeFileSync(join(path, 'images', '.gitkeep'), '');
    writeFileSync(join(path, 'images', 'loose.png'), png(640, 480));
    writeFileSync(join(path, 'images', 'alpha-tool', 'Photo.JPG'), jpeg(640, 480));
    mkdirSync(join(path, 'images', 'alpha-tool', 'old'));
    writeFileSync(join(path, 'images', 'alpha-tool', 'old', '1.png'), png(640, 480));
  });
  assert.deepEqual(located(dir), [
    ['images/alpha-tool/Photo.JPG', 'stray-file'], ['images/alpha-tool/old', 'stray-file'], ['images/loose.png', 'stray-file'],
  ]);
  const outside = { outsideContributor: true };
  assert.deepEqual(located(dir, { changed: ['images/alpha-tool/Photo.JPG'], ...outside }), [['images/alpha-tool/Photo.JPG', 'stray-file']]);
  assert.deepEqual(located(dir, { changed: ['images/alpha-tool/old/1.png'], ...outside }), [['images/alpha-tool/old/1.png', 'pr-scope']]);
  assert.deepEqual(located(dir, { changed: ['images/loose.png'], ...outside }), [['images/loose.png', 'pr-scope']]);
});

test('symbolic links in images/ are never followed', (t) => {
  const dir = copyOfFixture(t);
  try {
    symlinkSync(join(FIXTURE, 'images', 'alpha-tool', '1.png'), join(dir, 'images', 'beta-service', '2.png'));
    symlinkSync(join(FIXTURE, 'images', 'alpha-tool'), join(dir, 'images', 'delta-lib'));
  } catch (error) {
    if (error.code !== 'EPERM') throw error;
    t.skip('this account may not create symbolic links');
    return;
  }
  const expected = [['images/beta-service/2.png', 'stray-file'], ['images/delta-lib', 'stray-file']];
  assert.deepEqual(located(dir), expected);
  assert.deepEqual(located(dir, { changed: expected.map(([file]) => file), outsideContributor: true }),
    [['images/delta-lib', 'pr-scope'], ['images/beta-service/2.png', 'stray-file']]);
});

test('changed mode compares images with the entry when either side changes', (t) => {
  const outside = { outsideContributor: true };
  const dir = copyOfFixture(t);
  assert.deepEqual(located(dir, { changed: ['entries/alpha-tool.json', 'icons/alpha-tool.png', 'images/alpha-tool/1.png'], ...outside }), []);
  assert.deepEqual(validate(dir, { changed: ['images/beta-service/1.webp'] }).images.map((image) => image.file), ['images/beta-service/1.webp']);

  rmSync(join(dir, 'images', 'alpha-tool', '1.png'));
  assert.deepEqual(located(dir, { changed: ['images/alpha-tool/1.png'], ...outside }), [['entries/alpha-tool.json', 'image-file']]);
  editEntry(dir, 'beta-service', (data) => { delete data.images; });
  assert.deepEqual(located(dir, { changed: ['entries/beta-service.json'], ...outside }), [['images/beta-service/1.webp', 'image-file']]);
});

test('pr-size: images count together with their entry', (t) => {
  const dir = copyOfFixture(t);
  const three = ['entries/alpha-tool.json', 'images/alpha-tool/1.png', 'images/alpha-tool/conversion-report.jpg',
    'images/beta-service/1.webp', 'entries/delta-lib.json'];
  assert.deepEqual(located(dir, { changed: three, outsideContributor: true }), []);
  assert.deepEqual(located(dir, { changed: [...three, 'images/gone/1.png'], outsideContributor: true }), [['images/gone/1.png', 'pr-size']]);
});
