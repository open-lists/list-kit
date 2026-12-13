import assert from 'node:assert/strict';
import test from 'node:test';
import { formatFindings, surveyList } from '../lib/maintain.mjs';

const api = (name) => `https://api.github.com/repos/example-org/${name}`;
const healthy = (name, stars) => ({ full_name: `example-org/${name}`, archived: false, license: { spdx_id: 'MIT' }, stargazers_count: stars });

function entry(slug, changes = {}) {
  const data = { url: `https://${slug}.example.org/`, repository: `https://github.com/example-org/${slug}`, ...changes };
  return { slug, file: `entries/${slug}.json`, data };
}

/** Each route is a list of answers used in order; the last one repeats. */
function stubFetch(routes) {
  const calls = [];
  const fetch = async (url) => {
    calls.push(url);
    const answers = routes[url];
    if (!answers) throw new Error(`unexpected request to ${url}`);
    const answer = answers.length > 1 ? answers.shift() : answers[0];
    return typeof answer === 'number' ? new Response(null, { status: answer }) : Response.json(answer);
  };
  return { fetch, calls };
}

const survey = (entries, routes, previousStats = {}) =>
  surveyList({ entries }, { previousStats, fetch: stubFetch(routes).fetch, retryDelayMs: 0 });

test('stats hold stars and the archive flag of every GitHub repository', async () => {
  const { stats, findings } = await survey([entry('alpha'), entry('beta')], {
    'https://alpha.example.org/': [200], [api('alpha')]: [healthy('alpha', 1250)],
    'https://beta.example.org/': [200], [api('beta')]: [healthy('beta', 3)],
  });
  assert.deepEqual(stats, { alpha: { stars: 1250, archived: false }, beta: { stars: 3, archived: false } });
  assert.deepEqual(findings, []);
});

test('an entry without a GitHub repository has no stats', async () => {
  const gitlab = 'https://gitlab.com/example-org/gamma';
  const { stats, findings } = await survey(
    [entry('gamma', { repository: gitlab }), entry('delta', { repository: undefined })],
    { 'https://gamma.example.org/': [200], [gitlab]: [200], 'https://delta.example.org/': [200] });
  assert.deepEqual(stats, {});
  assert.deepEqual(findings, []);
});

test('a dead address, a missing, an archived and a moved repository are reported', async () => {
  const { stats, findings } = await survey([entry('dead'), entry('missing'), entry('archived'), entry('moved')], {
    'https://dead.example.org/': [404], [api('dead')]: [healthy('dead', 1)],
    'https://missing.example.org/': [200], [api('missing')]: [404],
    'https://archived.example.org/': [200], [api('archived')]: [{ ...healthy('archived', 9), archived: true }],
    'https://moved.example.org/': [200], [api('moved')]: [{ ...healthy('moved', 5), full_name: 'new-owner/moved' }],
  });
  assert.deepEqual(findings.map((finding) => [finding.slug, finding.kind, finding.target]), [
    ['dead', 'dead-address', 'https://dead.example.org/'],
    ['missing', 'missing-repository', 'https://github.com/example-org/missing'],
    ['archived', 'archived-repository', 'https://github.com/example-org/archived'],
    ['moved', 'moved-repository', 'https://github.com/example-org/moved'],
  ]);
  assert.deepEqual(stats.archived, { stars: 9, archived: true });
  assert.equal('missing' in stats, false);
});

test('an address that answers 5xx is reported only when the retry fails too', async () => {
  const flaky = await survey([entry('alpha')], { 'https://alpha.example.org/': [503, 503, 200], [api('alpha')]: [healthy('alpha', 1)] });
  assert.deepEqual(flaky.findings, []);
  const down = await survey([entry('alpha')], { 'https://alpha.example.org/': [503], [api('alpha')]: [healthy('alpha', 1)] });
  assert.deepEqual(down.findings.map((finding) => [finding.kind, finding.detail]), [['dead-address', 'HTTP 503 on two attempts']]);
});

test('a site that blocks automated requests is noted but is not a finding', async () => {
  for (const status of [401, 403, 429]) {
    const { findings, unverified } = await survey([entry('alpha')], { 'https://alpha.example.org/': [status], [api('alpha')]: [healthy('alpha', 1)] });
    assert.deepEqual(findings, [], String(status));
    assert.deepEqual(unverified, [{
      file: 'entries/alpha.json', target: 'https://alpha.example.org/', detail: `HTTP ${status}, the site refuses automated requests`,
    }]);
  }
});

test('a GitHub API error keeps the stats collected last time', async () => {
  const previous = { alpha: { stars: 77, archived: false } };
  const { stats, findings } = await survey([entry('alpha'), entry('beta')], {
    'https://alpha.example.org/': [200], [api('alpha')]: [502],
    'https://beta.example.org/': [200], [api('beta')]: [502],
  }, previous);
  assert.deepEqual(stats, previous);
  assert.deepEqual(findings, []);
});

test('the issue body groups findings by kind and sorts them by slug', () => {
  const finding = (slug, kind, detail) => ({ slug, kind, file: `entries/${slug}.json`, target: `https://${slug}.example.org/`, detail });
  const findings = [
    finding('zeta', 'dead-address', 'HTTP 404'),
    finding('beta', 'archived-repository', 'archived by its owner'),
    finding('alpha', 'dead-address', 'the host name does not resolve'),
  ];
  const body = formatFindings(findings);
  assert.equal(body, formatFindings(findings.toReversed()));
  assert.equal(body, [
    'The weekly check found 3 problems that need a maintainer. Nothing in the list was changed.',
    '',
    '### Dead address',
    '',
    '- [ ] `entries/alpha.json`: https://alpha.example.org/ (the host name does not resolve)',
    '- [ ] `entries/zeta.json`: https://zeta.example.org/ (HTTP 404)',
    '',
    '### Archived repository',
    '',
    '- [ ] `entries/beta.json`: https://beta.example.org/ (archived by its owner)',
    '',
    'Fix or remove each entry with a pull request. This issue is rewritten by the next weekly check and closed when nothing is left.',
    '',
  ].join('\n'));
});
