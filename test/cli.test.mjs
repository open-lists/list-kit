import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { KIT_ROOT, loadList, readCategories, readTags } from '../lib/list.mjs';
import { formatAnnotations, formatSummary } from '../lib/report.mjs';
import { validateList } from '../lib/validate.mjs';

const FIXTURE = join(KIT_ROOT, 'test', 'fixtures', 'awesome-sample');
const BROKEN = '{\n  "name": "Broken",\n  "url": "https://broken.example.org/",\n  "description": "Too short.",\n  "kind": "software",\n  "section": "tools",\n  "tags": ["json", "php"]\n}\n';

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'list-kit-cli-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function brokenCopy(t) {
  const dir = tempDir(t);
  cpSync(FIXTURE, dir, { recursive: true });
  writeFileSync(join(dir, 'entries', 'broken.json'), BROKEN);
  return dir;
}

function run(script, args, env = {}) {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(GITHUB_|ACTIONS_)/.test(name)));
  const result = spawnSync(process.execPath, [join(KIT_ROOT, 'bin', script), ...args], { encoding: 'utf8', env: { ...clean, ...env } });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

test('validate: a clean list exits 0 and prints the totals', () => {
  const result = run('validate.mjs', [FIXTURE]);
  assert.equal(result.code, 0);
  assert.equal(result.stdout.trim(), '0 errors, 0 warnings, 5 entries, 1 long description, 1 icon and 3 images checked.');
});

test('validate: an invalid entry exits 1 and is reported with file, line, problem and fix', (t) => {
  const result = run('validate.mjs', [brokenCopy(t)]);
  assert.equal(result.code, 1);
  assert.match(result.stdout, /^entries\/broken\.json:4 {2}error {2}schema\n {2}"description" has 10 characters; the minimum is 30\.\n {2}Fix: Write at least 30 characters\.$/m);
  assert.match(result.stdout, /^1 error, 0 warnings, 6 entries, 1 long description, 1 icon and 3 images checked\.$/m);
});

test('validate: in GitHub Actions problems become annotations and a run summary', (t) => {
  const dir = brokenCopy(t);
  const summary = join(dir, 'summary.md');
  const result = run('validate.mjs', [dir], { GITHUB_ACTIONS: 'true', GITHUB_STEP_SUMMARY: summary });
  assert.equal(result.code, 1);
  assert.match(result.stdout, /^::error file=entries\/broken\.json,line=4,title=schema::"description" has 10 characters; the minimum is 30\. Fix: Write at least 30 characters\.$/m);
  const text = readFileSync(summary, 'utf8');
  assert.match(text, /^## Entry check$/m);
  assert.match(text, /^\| entries\/broken\.json \| 4 \| error \| schema \| /m);
});

test('validate: --changed with NUL-separated paths limits the check to those files', (t) => {
  const dir = brokenCopy(t);
  const changed = join(dir, 'changed.txt');
  writeFileSync(changed, 'entries/alpha-tool.json\0entries/beta-service.json\0');
  const result = run('validate.mjs', [dir, '--changed', changed]);
  assert.equal(result.code, 0);
  assert.match(result.stdout, /2 entries, 1 long description, 1 icon and 3 images checked/);
});

test('validate: a NUL-separated path is taken literally, whatever characters it holds', (t) => {
  const dir = tempDir(t);
  cpSync(FIXTURE, dir, { recursive: true });
  const changed = join(dir, 'changed.txt');
  const outside = (paths) => {
    writeFileSync(changed, paths.map((path) => `${path}\0`).join(''));
    return run('validate.mjs', [dir, '--changed', changed, '--outside-contributor']);
  };
  assert.equal(outside(['entries/alpha-tool.json', 'icons/alpha-tool.png']).code, 0);
  // Both names would read as allowed paths if line breaks or backslashes were converted.
  for (const name of ['entries/alpha-tool.json\nicons/alpha-tool.png', 'icons\\alpha-tool.png']) {
    const result = outside([name]);
    assert.equal(result.code, 1, name);
    assert.match(result.stdout, /^1 error, 0 warnings, 0 entries checked\.$/m);
    assert.match(result.stdout, /pr-scope/);
  }
});

test('validate: a hand-written list of paths may use Windows line ends and separators', (t) => {
  const changed = join(tempDir(t), 'changed.txt');
  writeFileSync(changed, 'entries\\beta-service.json\r\nicons\\alpha-tool.png\r\n');
  const result = run('validate.mjs', [FIXTURE, '--changed', changed, '--outside-contributor']);
  assert.equal(result.code, 0, result.stdout);
  assert.match(result.stdout, /1 entry, 1 long description, 1 icon and 3 images checked/);
});

test('validate: a broken icon becomes an annotation at the icon file', (t) => {
  const dir = tempDir(t);
  cpSync(FIXTURE, dir, { recursive: true });
  writeFileSync(join(dir, 'icons', 'alpha-tool.png'), '<svg/>');
  const result = run('validate.mjs', [dir], { GITHUB_ACTIONS: 'true' });
  assert.equal(result.code, 1);
  assert.match(result.stdout, /^::error file=icons\/alpha-tool\.png,line=1,title=icon-format::The file is not a valid PNG image: it has no PNG signature\. Fix: /m);
});

test('validate: --outside-contributor rejects files outside entries/', (t) => {
  const dir = brokenCopy(t);
  const changed = join(dir, 'changed.txt');
  writeFileSync(changed, 'entries/alpha-tool.json\nREADME.md\n');
  const result = run('validate.mjs', [dir, '--changed', changed, '--outside-contributor']);
  assert.equal(result.code, 1);
  assert.match(result.stdout, /^README\.md:1 {2}error {2}pr-scope$/m);
});

test('validate: wrong usage exits 2', () => {
  assert.equal(run('validate.mjs', [FIXTURE, '--no-such-option']).code, 2);
  assert.equal(run('validate.mjs', [FIXTURE, '--outside-contributor']).code, 2);
});

test('annotations escape characters that could start another workflow command', () => {
  const [line] = formatAnnotations([{
    file: 'entries/a,b:c.json', line: 3, rule: 'json', level: 'error',
    message: 'Broken\n::warning::injected 100%', fix: 'Repair it.',
  }]).split('\n');
  assert.equal(line, '::error file=entries/a%2Cb%3Ac.json,line=3,title=json::Broken%0A::warning::injected 100%25 Fix: Repair it.');
});

test('the run summary keeps table cells on one line', () => {
  const summary = formatSummary([{
    file: 'entries/a.json', line: 1, rule: 'json', level: 'error', message: 'a | b\nc <script>', fix: 'Repair it.',
  }], { entries: 1, descriptions: 0, icons: 0, images: 0 });
  assert.match(summary, /^\| entries\/a\.json \| 1 \| error \| json \| a \\\| b c &lt;script> \| Repair it\. \|$/m);
});

test('new-list: creates a skeleton that passes validation and calls the shared workflows', (t) => {
  const target = join(tempDir(t), 'awesome-sample');
  const result = run('new-list.mjs', [target, '--title', 'Awesome Sample', '--tagline', 'Sample projects used by the tests.',
    '--category', 'cat_development', '--open-source']);
  assert.equal(result.code, 0, result.stderr);

  for (const file of ['list.json', 'catalog.lock.json', 'README.md', 'AGENTS.md', 'CLAUDE.md', 'CONTRIBUTING.md', 'LICENSE',
    '.gitattributes', '.github/pull_request_template.md', '.github/workflows/check.yml', '.github/workflows/publish.yml',
    '.github/workflows/maintain.yml']) {
    assert.ok(existsSync(join(target, file)), file);
  }
  assert.deepEqual(readdirSync(join(target, 'entries')), ['.gitkeep']);
  assert.deepEqual(readdirSync(join(target, 'descriptions')), ['.gitkeep']);
  assert.deepEqual(readdirSync(join(target, 'icons')), ['.gitkeep']);
  assert.deepEqual(readdirSync(join(target, 'images')), ['.gitkeep']);
  assert.equal(readFileSync(join(target, 'catalog.lock.json'), 'utf8'), '{}\n');
  assert.match(readFileSync(join(target, 'LICENSE'), 'utf8'), /^Creative Commons Legal Code\n\nCC0 1\.0 Universal/);
  assert.match(readFileSync(join(target, 'README.md'), 'utf8'), /^# Awesome Sample \[!\[Awesome\].+\n\n> Sample projects used by the tests\.\n/);
  for (const name of ['check', 'publish', 'maintain']) {
    assert.match(readFileSync(join(target, '.github', 'workflows', `${name}.yml`), 'utf8'),
      new RegExp(`uses: open-lists/list-kit/\\.github/workflows/${name}\\.yml@main`));
  }

  const list = loadList(target);
  assert.equal(list.settings.data.requiresOpenSource, true);
  assert.deepEqual(validateList(list, { tags: readTags(), categories: readCategories() }).problems, []);
});

test('new-list: refuses a wrong name, invalid settings and a directory that is in use', (t) => {
  const parent = tempDir(t);
  const args = ['--title', 'Awesome Sample', '--tagline', 'Sample projects used by the tests.', '--category', 'cat_development'];

  assert.equal(run('new-list.mjs', [join(parent, 'sample-list'), ...args]).code, 2);
  assert.equal(existsSync(join(parent, 'sample-list')), false);

  const short = run('new-list.mjs', [join(parent, 'awesome-short'), '--title', 'Awesome Short', '--tagline', 'Too short.', '--category', 'cat_development']);
  assert.equal(short.code, 2);
  assert.match(short.stderr, /"tagline" has 10 characters/);
  assert.equal(existsSync(join(parent, 'awesome-short')), false);

  const unknown = run('new-list.mjs', [join(parent, 'awesome-unknown'), ...args.with(-1, 'cat_missing')]);
  assert.equal(unknown.code, 2);
  assert.match(unknown.stderr, /cat_missing is not in data\/categories\.json/);

  const target = join(parent, 'awesome-sample');
  assert.equal(run('new-list.mjs', [target, ...args]).code, 0);
  const again = run('new-list.mjs', [target, ...args]);
  assert.equal(again.code, 2);
  assert.match(again.stderr, /already exists and is not empty/);
});

test('payload: prints the request body as JSON', () => {
  const result = run('payload.mjs', [FIXTURE, '--repository', 'example-org/awesome-sample', '--commit', 'abc123']);
  assert.equal(result.code, 0, result.stderr);
  const body = JSON.parse(result.stdout);
  assert.equal(body.repository, 'example-org/awesome-sample');
  assert.equal(body.entries.length, 5);
});

test('readme: rewrites README.md to the snapshot', (t) => {
  const dir = tempDir(t);
  cpSync(FIXTURE, dir, { recursive: true });
  writeFileSync(join(dir, 'README.md'), 'edited by hand\n');
  assert.equal(run('readme.mjs', [dir]).code, 0);
  assert.equal(readFileSync(join(dir, 'README.md'), 'utf8'), readFileSync(join(FIXTURE, 'README.md'), 'utf8'));
});
