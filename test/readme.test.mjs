import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { KIT_ROOT, loadValidList, readLock, readStats } from '../lib/list.mjs';
import { BADGE_LIMIT, renderReadme } from '../lib/readme.mjs';

const FIXTURE = join(KIT_ROOT, 'test', 'fixtures', 'awesome-sample');

function fixture() {
  const list = loadValidList(FIXTURE);
  return { settings: list.settings.data, entries: list.entries, lock: readLock(FIXTURE), stats: readStats(FIXTURE) };
}

function manyEntries(count) {
  const entries = [];
  const lock = {};
  for (let index = 0; index < count; index++) {
    const slug = `project-${String(index).padStart(2, '0')}`;
    entries.push({ slug, data: {
      name: `Project ${index}`, url: `https://${slug}.example.org/`, repository: `https://github.com/example-org/${slug}`,
      description: 'Library that formats numbers for display.', section: 'tools',
    } });
    lock[slug] = { id: index, url: `https://katalog.nks-hub.cz/en/${slug}` };
  }
  return { settings: fixture().settings, entries, lock };
}

test('README of the fixture list matches the stored snapshot', () => {
  assert.equal(renderReadme(fixture()), readFileSync(join(FIXTURE, 'README.md'), 'utf8'));
});

test('an entry without a lock record is not listed and not counted', () => {
  const readme = renderReadme(fixture());
  assert.equal(readme.includes('Omega Draft'), false);
  assert.match(readme, /badge\/entries-4-blue/);
});

test('the output does not depend on the order in which entries were read', () => {
  const input = fixture();
  assert.equal(renderReadme({ ...input, entries: input.entries.toReversed() }), renderReadme(input));
});

test('a section without listed entries is left out of the body and of the contents', () => {
  const readme = renderReadme(fixture());
  assert.equal(readme.includes('Section without entries'), false);
});

test('sections follow list.json order and entries are sorted by name without case', () => {
  const readme = renderReadme(fixture());
  const order = ['## Tools', '[Alpha Tool]', '[Delta \\[lib\\]]', '## Hosted services', '[beta service]', '[Gamma Server]', '## Contributing']
    .map((text) => readme.indexOf(text));
  assert.equal(order.includes(-1), false);
  assert.deepEqual(order, order.toSorted((a, b) => a - b));
});

test('the README follows the awesome-lint rules for the heading, contents and licence', () => {
  const readme = renderReadme(fixture());
  assert.match(readme, /^# .+ \[!\[Awesome\]\(https:\/\/awesome\.re\/badge\.svg\)\]\(https:\/\/awesome\.re\)\n/);
  assert.equal(readme.includes('](#contributing)'), false);
  assert.equal(readme.includes('## License'), false);
  assert.equal(readme.split('](LICENSE)').length - 1, 1);
});

test('an entry whose url is its repository gets one link', () => {
  const line = renderReadme(fixture()).split('\n').find((text) => text.includes('Delta'));
  assert.equal(line.includes('[web]'), false);
  assert.match(line, /\[repo\]\(https:\/\/codeberg\.org\/example-org\/delta-lib\)/);
});

test('an entry without a catalog page links its name to the website', () => {
  const input = { ...manyEntries(2), stats: {} };
  input.lock['project-00'].url = null;
  const lines = renderReadme(input).split('\n');
  const bare = lines.find((text) => text.includes('Project 0]'));
  assert.match(bare, /^- \[Project 0\]\(https:\/\/project-00\.example\.org\/\) - /);
  assert.equal(bare.includes('[web]'), false);
  assert.equal(bare.includes('(null)'), false);
  assert.match(lines.find((text) => text.includes('Project 1]')), /\[web\]\(https:\/\/project-01\.example\.org\/\)/);
});

test(`below ${BADGE_LIMIT} entries stars are shields.io badges`, () => {
  const readme = renderReadme({ ...manyEntries(BADGE_LIMIT - 1), stats: { 'project-00': { stars: 7, archived: false } } });
  assert.match(readme, /!\[stars\]\(https:\/\/img\.shields\.io\/github\/stars\/example-org\/project-00\?style=flat\)/);
  assert.equal(readme.includes('\u2605'), false);
});

test(`from ${BADGE_LIMIT} entries on stars are numbers from stats.json`, () => {
  const readme = renderReadme({ ...manyEntries(BADGE_LIMIT), stats: { 'project-00': { stars: 1250, archived: false } } });
  assert.equal(readme.includes('img.shields.io/github/stars'), false);
  const lines = readme.split('\n');
  assert.match(lines.find((line) => line.includes('[Project 0]')), /\[repo\]\(https:\/\/github\.com\/example-org\/project-00\) \u2605 1250$/);
  assert.match(lines.find((line) => line.includes('[Project 1]')), /\[repo\]\(https:\/\/github\.com\/example-org\/project-01\)$/);
});

test('a section named like a fixed heading gets a numbered anchor', () => {
  const input = fixture();
  input.settings = { ...input.settings, sections: [{ id: 'tools', title: 'License' }, { id: 'services', title: 'Contents' }] };
  const readme = renderReadme(input);
  assert.match(readme, /- \[License\]\(#license\)\n- \[Contents\]\(#contents-1\)\n\n/);
});
