import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { KIT_ROOT } from '../lib/list.mjs';
import { mediaWarnings, nextLock } from '../lib/publish.mjs';

const FIXTURE = join(KIT_ROOT, 'test', 'fixtures', 'awesome-sample');
const SLUGS = ['alpha-tool', 'beta-service', 'delta-lib', 'gamma-server', 'omega-draft'];
const COMMIT = '0123456789abcdef0123456789abcdef01234567';
const OIDC_JWT = 'header.payload.signature';

const ok = (slug, status, id) =>
  ({ slug, status, entryId: id, url: `https://katalog.nks-hub.cz/en/${slug}`, error: null });
const failed = (slug, error) => ({ slug, status: 'failed', entryId: null, url: null, error });

/** Fake catalog and OIDC provider. `ingest` receives the parsed body and returns [status, body]. */
async function startCatalog(ingest) {
  const requests = [];
  const server = createServer((request, response) => {
    let raw = '';
    request.on('data', (chunk) => { raw += chunk; });
    request.on('end', () => {
      requests.push({ method: request.method, url: request.url, headers: request.headers, body: raw });
      if (request.url.startsWith('/token')) {
        response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ value: OIDC_JWT }));
        return;
      }
      const [status, body] = ingest(JSON.parse(raw));
      response.writeHead(status, { 'Content-Type': typeof body === 'string' ? 'text/html' : 'application/json' })
        .end(typeof body === 'string' ? body : JSON.stringify(body));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, requests, close: () => server.close() };
}

function copyOfFixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'list-kit-publish-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  cpSync(FIXTURE, dir, { recursive: true });
  return dir;
}

/** Runs bin/publish.mjs with an environment that holds nothing from an enclosing CI run. */
function runPublish(dir, env) {
  const clean = Object.fromEntries(Object.entries(process.env)
    .filter(([name]) => !/^(GITHUB_|ACTIONS_|CATALOG_)/.test(name)));
  return new Promise((resolve) => {
    execFile(process.execPath, [join(KIT_ROOT, 'bin', 'publish.mjs'), dir, '--repository', 'example-org/awesome-sample', '--commit', COMMIT],
      { env: { ...clean, ...env } },
      (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr }));
  });
}

const read = (dir, file) => readFileSync(join(dir, file), 'utf8');

test('success: every entry lands in the lock and in the README', async (t) => {
  const catalog = await startCatalog((body) => [200, {
    results: body.entries.map((entry, index) => ok(entry.slug, index === 4 ? 'created' : 'unchanged', 101 + index)),
  }]);
  t.after(catalog.close);
  const dir = copyOfFixture(t);
  const outputFile = join(dir, 'github-output.txt');
  const summaryFile = join(dir, 'summary.md');

  const run = await runPublish(dir, {
    CATALOG_URL: `${catalog.url}/`, CATALOG_TOKEN: 'local-token', GITHUB_OUTPUT: outputFile, GITHUB_STEP_SUMMARY: summaryFile,
  });

  assert.equal(run.code, 0, run.stderr);
  const [request] = catalog.requests;
  assert.equal(request.method, 'POST');
  assert.equal(request.url, '/api/v1/catalog/ingest/github');
  assert.equal(request.headers.authorization, 'Bearer local-token');
  assert.equal(request.headers['content-type'], 'application/json');
  assert.equal(request.headers.accept, 'application/json');
  assert.equal(request.headers['user-agent'], 'open-lists-list-kit');
  const body = JSON.parse(request.body);
  assert.equal(body.schema, 1);
  assert.equal(body.repository, 'example-org/awesome-sample');
  assert.equal(body.commit, COMMIT);
  assert.deepEqual(body.entries.map((entry) => entry.slug), SLUGS);

  const lock = JSON.parse(read(dir, 'catalog.lock.json'));
  assert.deepEqual(Object.keys(lock), SLUGS);
  assert.deepEqual(lock['omega-draft'], { id: 105, url: 'https://katalog.nks-hub.cz/en/omega-draft' });
  assert.match(read(dir, 'README.md'), /\[Omega Draft\]\(https:\/\/katalog\.nks-hub\.cz\/en\/omega-draft\)/);
  assert.equal(readFileSync(outputFile, 'utf8'), 'written=true\n');
  assert.match(readFileSync(summaryFile, 'utf8'), /\| created \| 1 \|\n\| unchanged \| 4 \|/);
});

test('partial failure: exit code 1, reasons printed, failed entries stay out of the README', async (t) => {
  const catalog = await startCatalog(() => [200, { results: [
    ok('alpha-tool', 'updated', 101),
    ok('beta-service', 'linked', 202),
    ok('delta-lib', 'restored', 103),
    failed('gamma-server', 'The repository address belongs to another entry.'),
    failed('omega-draft', 'The category cat_networking does not exist.'),
    { slug: 'removed-entry', status: 'hidden', entryId: 90, url: null, error: null },
  ] }]);
  t.after(catalog.close);
  const dir = copyOfFixture(t);

  const run = await runPublish(dir, { CATALOG_URL: catalog.url, CATALOG_TOKEN: 'local-token' });

  assert.equal(run.code, 1);
  assert.match(run.stdout, /`omega-draft`: The category cat_networking does not exist\./);
  assert.match(run.stdout, /`gamma-server`: The repository address belongs to another entry\./);
  const lock = JSON.parse(read(dir, 'catalog.lock.json'));
  // gamma-server was published before, so its page still exists and the old record stays.
  assert.deepEqual(Object.keys(lock), ['alpha-tool', 'beta-service', 'delta-lib', 'gamma-server']);
  assert.deepEqual(lock['beta-service'], { id: 202, url: 'https://katalog.nks-hub.cz/en/beta-service' });
  assert.deepEqual(lock['gamma-server'], { id: 104, url: 'https://katalog.nks-hub.cz/en/gamma-server' });
  assert.equal(read(dir, 'README.md').includes('Omega Draft'), false);
});

for (const [name, answer] of [
  ['the catalog refuses a run that would hide too many entries', [409, { error: 'Refusing to hide 12 of 20 entries.' }]],
  ['the catalog fails with an HTML error page', [500, '<h1>Internal Server Error</h1>']],
  ['the catalog rejects the token', [401, { error: 'Invalid token.' }]],
  ['the catalog answers 200 without results', [200, { message: 'ok' }]],
  ['the catalog fails after it built some results', [502, { results: [ok('alpha-tool', 'updated', 101)] }]],
]) {
  test(`${name}: lock and README stay byte for byte the same`, async (t) => {
    const catalog = await startCatalog(() => answer);
    t.after(catalog.close);
    const dir = copyOfFixture(t);
    const before = [read(dir, 'catalog.lock.json'), read(dir, 'README.md')];
    const outputFile = join(dir, 'github-output.txt');

    const run = await runPublish(dir, { CATALOG_URL: catalog.url, CATALOG_TOKEN: 'local-token', GITHUB_OUTPUT: outputFile });

    assert.equal(run.code, 1);
    assert.match(run.stderr, new RegExp(`The catalog answered HTTP ${answer[0]}`));
    assert.match(run.stderr, /were left as they are/);
    assert.deepEqual([read(dir, 'catalog.lock.json'), read(dir, 'README.md')], before);
    assert.equal(existsSync(outputFile), false);
  });
}

test('an invalid list is not sent at all', async (t) => {
  const catalog = await startCatalog(() => [200, { results: [] }]);
  t.after(catalog.close);
  const dir = copyOfFixture(t);
  writeFileSync(join(dir, 'entries', 'broken.json'), '{ "name": "Broken" }\n');
  const before = read(dir, 'catalog.lock.json');

  const run = await runPublish(dir, { CATALOG_URL: catalog.url, CATALOG_TOKEN: 'local-token' });

  assert.equal(run.code, 1);
  assert.match(run.stdout, /entries\/broken\.json/);
  assert.match(run.stderr, /nothing was sent to the catalog/);
  assert.equal(catalog.requests.length, 0);
  assert.equal(read(dir, 'catalog.lock.json'), before);
});

test('in GitHub Actions the token comes from the OIDC provider with the catalog as audience', async (t) => {
  const catalog = await startCatalog((body) => [200, {
    results: body.entries.map((entry, index) => ok(entry.slug, 'unchanged', 101 + index)),
  }]);
  t.after(catalog.close);
  const dir = copyOfFixture(t);

  const run = await runPublish(dir, {
    CATALOG_URL: catalog.url,
    CATALOG_TOKEN: 'must-not-be-used',
    GITHUB_ACTIONS: 'true',
    ACTIONS_ID_TOKEN_REQUEST_URL: `${catalog.url}/token?api-version=2.0`,
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'runner-request-token',
  });

  assert.equal(run.code, 0, run.stderr);
  const [tokenRequest, ingestRequest] = catalog.requests;
  assert.equal(tokenRequest.method, 'GET');
  assert.equal(tokenRequest.url, `/token?api-version=2.0&audience=${encodeURIComponent(catalog.url)}`);
  assert.equal(tokenRequest.headers.authorization, 'Bearer runner-request-token');
  assert.equal(ingestRequest.headers.authorization, `Bearer ${OIDC_JWT}`);
  assert.match(run.stdout, new RegExp(`^::add-mask::${OIDC_JWT}$`, 'm'));
});

test('an icon the catalog refused is a warning at the icon file and does not fail the run', async (t) => {
  const iconError = 'The image could not be decoded.\n::error::injected | <b>';
  const catalog = await startCatalog((body) => [200, {
    results: body.entries.map((entry, index) => ({ ...ok(entry.slug, 'unchanged', 101 + index), ...(index === 0 && { iconError }) })),
  }]);
  t.after(catalog.close);
  const dir = copyOfFixture(t);
  const summaryFile = join(dir, 'summary.md');

  const run = await runPublish(dir, {
    CATALOG_URL: catalog.url,
    GITHUB_ACTIONS: 'true',
    ACTIONS_ID_TOKEN_REQUEST_URL: `${catalog.url}/token?api-version=2.0`,
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'runner-request-token',
    GITHUB_STEP_SUMMARY: summaryFile,
  });

  assert.equal(run.code, 0, run.stderr);
  const { entries } = JSON.parse(catalog.requests[1].body);
  assert.deepEqual(entries.filter((entry) => entry.iconSha256).map((entry) => entry.slug), ['alpha-tool']);
  const warnings = run.stdout.split('\n').filter((line) => line.startsWith('::warning'));
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /^::warning file=icons\/alpha-tool\.png,line=1,title=icon::The catalog did not accept the icon: The image could not be decoded\.%0A::error::injected/);
  assert.equal(/^::error/m.test(run.stdout), false);
  assert.match(readFileSync(summaryFile, 'utf8'),
    /^### Icons that were not accepted\n\n- `icons\/alpha-tool\.png`: The image could not be decoded\. ::error::injected \| {2}b>$/m);
  assert.equal(Object.keys(JSON.parse(read(dir, 'catalog.lock.json'))).length, 5);
});

test('images the catalog refused are a warning at the entry file and do not fail the run', async (t) => {
  const catalog = await startCatalog((body) => [200, {
    results: body.entries.map((entry, index) =>
      ({ ...ok(entry.slug, 'unchanged', 101 + index), ...(index === 1 && { imagesError: '1.webp: hash_mismatch' }) })),
  }]);
  t.after(catalog.close);
  const dir = copyOfFixture(t);

  const run = await runPublish(dir, {
    CATALOG_URL: catalog.url,
    GITHUB_ACTIONS: 'true',
    ACTIONS_ID_TOKEN_REQUEST_URL: `${catalog.url}/token?api-version=2.0`,
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'runner-request-token',
  });

  assert.equal(run.code, 0, run.stderr);
  const { entries } = JSON.parse(catalog.requests[1].body);
  assert.deepEqual(entries.filter((entry) => entry.images).map((entry) => [entry.slug, entry.images.length]), [['alpha-tool', 2], ['beta-service', 1]]);
  assert.match(run.stdout, /^::warning file=entries\/beta-service\.json,line=1,title=images::The catalog kept the previous images of the entry: 1\.webp: hash_mismatch Fix: /m);
  assert.match(run.stdout, /^### Entries whose images were not updated\n\n- `images\/beta-service\/`: 1\.webp: hash_mismatch$/m);
});

test('mediaWarnings: results without iconError and imagesError, or with null, give none', () => {
  assert.deepEqual(mediaWarnings([ok('alpha', 'created', 1), { ...ok('beta', 'updated', 2), iconError: null, imagesError: null }]), []);
});

test('a list with a broken icon is not sent at all', async (t) => {
  const catalog = await startCatalog(() => [200, { results: [] }]);
  t.after(catalog.close);
  const dir = copyOfFixture(t);
  writeFileSync(join(dir, 'icons', 'beta-service.png'), 'GIF89a');

  const run = await runPublish(dir, { CATALOG_URL: catalog.url, CATALOG_TOKEN: 'local-token' });

  assert.equal(run.code, 1);
  assert.match(run.stdout, /^icons\/beta-service\.png:1 {2}error {2}icon-format$/m);
  assert.equal(catalog.requests.length, 0);
});

test('without any token the run stops before it calls the catalog', async (t) => {
  const catalog = await startCatalog(() => [200, { results: [] }]);
  t.after(catalog.close);
  const dir = copyOfFixture(t);

  const run = await runPublish(dir, { CATALOG_URL: catalog.url });

  assert.notEqual(run.code, 0);
  assert.match(run.stderr, /No token for the catalog/);
  assert.equal(catalog.requests.length, 0);
});

test('nextLock keeps successful statuses, drops hidden and reports failures', () => {
  const previous = { kept: { id: 1, url: 'https://katalog.nks-hub.cz/en/kept' }, gone: { id: 2, url: 'https://katalog.nks-hub.cz/en/gone' } };
  const results = [
    ok('created', 'created', 10), ok('updated', 'updated', 11), ok('unchanged', 'unchanged', 12),
    ok('linked', 'linked', 13), ok('restored', 'restored', 14),
    { slug: 'hidden', status: 'hidden', entryId: 15, url: null, error: null },
    failed('kept', 'Timeout while saving.'),
    failed('deleted-file', 'Could not hide the entry.'),
  ];
  const slugs = ['created', 'updated', 'unchanged', 'linked', 'restored', 'hidden', 'kept', 'silent'];

  const { lock, failures } = nextLock(previous, results, slugs);

  assert.deepEqual(Object.keys(lock), ['created', 'updated', 'unchanged', 'linked', 'restored', 'kept']);
  assert.deepEqual(lock.created, { id: 10, url: 'https://katalog.nks-hub.cz/en/created' });
  assert.deepEqual(lock.kept, previous.kept);
  assert.deepEqual(failures, [
    { slug: 'kept', error: 'Timeout while saving.' },
    { slug: 'silent', error: 'the catalog returned no result' },
    { slug: 'deleted-file', error: 'Could not hide the entry.' },
  ]);
});
