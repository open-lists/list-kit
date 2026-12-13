import assert from 'node:assert/strict';
import test from 'node:test';
import { checkNetwork, inspectGithubRepository, probeUrl } from '../lib/network.mjs';

const URL_OK = 'https://alpha.example.org/';
const REPOSITORY = 'https://github.com/example-org/alpha-tool';
const API = 'https://api.github.com/repos/example-org/alpha-tool';
const HEALTHY = { full_name: 'example-org/alpha-tool', archived: false, license: { spdx_id: 'MIT' }, stargazers_count: 42 };

const networkError = (code) => Object.assign(new TypeError('fetch failed'), { cause: { code } });
const timeout = () => Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });

/** Routes map an address to a status, a JSON body, a Response factory or an Error to throw. */
function stubFetch(routes) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, headers: init.headers });
    const route = routes[url];
    if (route === undefined) throw new Error(`unexpected request to ${url}`);
    if (route instanceof Error) throw route;
    if (typeof route === 'number') return new Response(null, { status: route });
    return typeof route === 'function' ? route() : Response.json(route);
  };
  return { fetch, calls };
}

function entry(changes = {}) {
  const data = {
    name: 'Alpha Tool', url: URL_OK, repository: REPOSITORY, description: 'Command-line tool that converts CSV files to JSON.',
    kind: 'software', section: 'tools', tags: ['cli'], license: 'MIT', ...changes,
  };
  return { slug: 'alpha', file: 'entries/alpha.json', text: JSON.stringify(data, null, 2), data };
}

async function found(changes, routes) {
  const problems = await checkNetwork([entry(changes)], { fetch: stubFetch(routes).fetch });
  return problems.map((problem) => `${problem.level}:${problem.rule}`);
}

test('probeUrl: 2xx is ok, 404 and 410 are dead, other statuses are unverified', async () => {
  const states = {};
  for (const status of [200, 204, 404, 410, 401, 403, 429, 500, 503]) {
    const { fetch } = stubFetch({ [URL_OK]: status });
    states[status] = (await probeUrl(URL_OK, { fetch })).state;
  }
  assert.deepEqual(states, {
    200: 'ok', 204: 'ok', 404: 'dead', 410: 'dead',
    401: 'unverified', 403: 'unverified', 429: 'unverified', 500: 'unverified', 503: 'unverified',
  });
});

test('probeUrl: unknown host and broken certificate are dead, timeout and reset are unverified', async () => {
  const state = async (error) => (await probeUrl(URL_OK, { fetch: stubFetch({ [URL_OK]: error }).fetch })).state;
  assert.equal(await state(networkError('ENOTFOUND')), 'dead');
  assert.equal(await state(networkError('CERT_HAS_EXPIRED')), 'dead');
  assert.equal(await state(networkError('ERR_TLS_CERT_ALTNAME_INVALID')), 'dead');
  assert.equal(await state(timeout()), 'unverified');
  assert.equal(await state(networkError('ECONNRESET')), 'unverified');
});

test('inspectGithubRepository: reads name, archive flag, licence and stars', async () => {
  const { fetch, calls } = stubFetch({ [API]: HEALTHY });
  assert.deepEqual(await inspectGithubRepository(REPOSITORY, { fetch, token: 'secret-token' }), {
    state: 'ok', fullName: 'example-org/alpha-tool', archived: false, license: 'MIT', stars: 42,
  });
  assert.equal(calls[0].headers.Authorization, 'Bearer secret-token');
  assert.equal(calls[0].headers['X-GitHub-Api-Version'], '2022-11-28');
});

test('inspectGithubRepository: no Authorization header without a token', async () => {
  const { fetch, calls } = stubFetch({ [API]: HEALTHY });
  await inspectGithubRepository(REPOSITORY, { fetch });
  assert.equal('Authorization' in calls[0].headers, false);
});

test('inspectGithubRepository: 404 is missing, a rate limit is unverified', async () => {
  assert.equal((await inspectGithubRepository(REPOSITORY, { fetch: stubFetch({ [API]: 404 }).fetch })).state, 'missing');
  const limited = () => new Response(null, { status: 403, headers: { 'x-ratelimit-remaining': '0' } });
  const result = await inspectGithubRepository(REPOSITORY, { fetch: stubFetch({ [API]: limited }).fetch });
  assert.deepEqual(result, { state: 'unverified', detail: 'GitHub API rate limit reached' });
});

test('a healthy entry has no network problems', async () => {
  assert.deepEqual(await found({}, { [URL_OK]: 200, [API]: HEALTHY }), []);
});

test('url-dead and url-unverified', async () => {
  assert.deepEqual(await found({}, { [URL_OK]: 404, [API]: HEALTHY }), ['error:url-dead']);
  assert.deepEqual(await found({}, { [URL_OK]: networkError('ENOTFOUND'), [API]: HEALTHY }), ['error:url-dead']);
  assert.deepEqual(await found({}, { [URL_OK]: 403, [API]: HEALTHY }), ['warning:url-unverified']);
});

test('repository-missing, repository-archived and repository-moved', async () => {
  assert.deepEqual(await found({}, { [URL_OK]: 200, [API]: 404 }), ['error:repository-missing']);
  assert.deepEqual(await found({}, { [URL_OK]: 200, [API]: { ...HEALTHY, archived: true } }), ['error:repository-archived']);
  assert.deepEqual(await found({}, { [URL_OK]: 200, [API]: { ...HEALTHY, full_name: 'new-owner/alpha-tool' } }), ['error:repository-moved']);
  assert.deepEqual(await found({}, { [URL_OK]: 200, [API]: { ...HEALTHY, full_name: 'Example-Org/Alpha-Tool' } }), []);
  assert.deepEqual(await found({}, { [URL_OK]: 200, [API]: 502 }), ['warning:repository-unverified']);
});

test('license-mismatch compares SPDX ids without case and without -only or -or-later', async () => {
  const withLicense = (spdx) => ({ [URL_OK]: 200, [API]: { ...HEALTHY, license: { spdx_id: spdx } } });
  assert.deepEqual(await found({ license: 'mit' }, withLicense('MIT')), []);
  assert.deepEqual(await found({ license: 'GPL-3.0-or-later' }, withLicense('GPL-3.0')), []);
  assert.deepEqual(await found({ license: 'Apache-2.0' }, withLicense('MIT')), ['error:license-mismatch']);
  assert.deepEqual(await found({ license: 'proprietary' }, withLicense('MIT')), ['error:license-mismatch']);
});

test('license-unverified when GitHub does not recognise the licence', async () => {
  assert.deepEqual(await found({}, { [URL_OK]: 200, [API]: { ...HEALTHY, license: { spdx_id: 'NOASSERTION' } } }), ['warning:license-unverified']);
  assert.deepEqual(await found({}, { [URL_OK]: 200, [API]: { ...HEALTHY, license: null } }), ['warning:license-unverified']);
});

test('a GitLab or Codeberg repository is only requested, not inspected', async () => {
  const repository = 'https://gitlab.com/example-org/alpha-tool';
  assert.deepEqual(await found({ repository }, { [URL_OK]: 200, [repository]: 200 }), []);
  assert.deepEqual(await found({ repository }, { [URL_OK]: 200, [repository]: 404 }), ['error:url-dead']);
});

test('an entry whose url is its GitHub repository costs one API request', async () => {
  const { fetch, calls } = stubFetch({ [API]: HEALTHY });
  assert.deepEqual(await checkNetwork([entry({ url: `${REPOSITORY}/` })], { fetch }), []);
  assert.deepEqual(calls.map((call) => call.url), [API]);
});

test('an entry without a repository gets only its url requested', async () => {
  const { repository, license, ...data } = entry().data;
  const { fetch, calls } = stubFetch({ [URL_OK]: 200 });
  const bare = { slug: 'alpha', file: 'entries/alpha.json', text: JSON.stringify(data, null, 2), data };
  assert.deepEqual(await checkNetwork([bare], { fetch }), []);
  assert.deepEqual(calls.map((call) => call.url), [URL_OK]);
});
