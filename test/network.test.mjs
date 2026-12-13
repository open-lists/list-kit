import assert from 'node:assert/strict';
import test from 'node:test';
import { checkNetwork, inspectGithubRepository, probeUrl } from '../lib/network.mjs';

const URL_OK = 'https://alpha.example.org/';
const REPOSITORY = 'https://github.com/example-org/alpha-tool';
const API = 'https://api.github.com/repos/example-org/alpha-tool';
const HEALTHY = { full_name: 'example-org/alpha-tool', archived: false, license: { spdx_id: 'MIT' }, stargazers_count: 42 };

const networkError = (code) => Object.assign(new TypeError('fetch failed'), { cause: { code } });
const timeout = () => Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });

/**
 * A route is one answer, or a list of answers used in order with the last one repeating.
 * An answer is a status, a JSON body, a Response factory or an Error to throw.
 */
function stubFetch(routes) {
  const calls = [];
  const queues = new Map(Object.entries(routes).map(([url, route]) => [url, Array.isArray(route) ? [...route] : [route]]));
  const fetch = async (url, init) => {
    calls.push({ url, method: init.method ?? 'GET', headers: init.headers });
    const queue = queues.get(url);
    if (!queue) throw new Error(`unexpected request to ${url}`);
    const answer = queue.length > 1 ? queue.shift() : queue[0];
    if (answer instanceof Error) throw answer;
    if (typeof answer === 'number') return new Response(null, { status: answer });
    return typeof answer === 'function' ? answer() : Response.json(answer);
  };
  return { fetch, calls };
}

async function probe(route) {
  const { fetch, calls } = stubFetch({ [URL_OK]: route });
  const result = await probeUrl(URL_OK, { fetch, retryDelayMs: 0 });
  return { ...result, methods: calls.map((call) => call.method), agents: calls.map((call) => call.headers['User-Agent']) };
}

function entry(changes = {}) {
  const data = {
    name: 'Alpha Tool', url: URL_OK, repository: REPOSITORY, description: 'Command-line tool that converts CSV files to JSON.',
    kind: 'software', section: 'tools', tags: ['cli'], license: 'MIT', ...changes,
  };
  return { slug: 'alpha', file: 'entries/alpha.json', text: JSON.stringify(data, null, 2), data };
}

async function found(changes, routes) {
  const problems = await checkNetwork([entry(changes)], { fetch: stubFetch(routes).fetch, retryDelayMs: 0 });
  return problems.map((problem) => `${problem.level}:${problem.rule}`);
}

test('probeUrl: a HEAD request with browser headers settles an address that answers 2xx', async () => {
  const result = await probe(200);
  assert.equal(result.state, 'ok');
  assert.deepEqual(result.methods, ['HEAD']);
  assert.match(result.agents[0], /^Mozilla\/5\.0 .*Chrome\//);
});

test('probeUrl: GET decides when HEAD is refused', async () => {
  for (const refusal of [403, 405, 501]) {
    const result = await probe([refusal, 200]);
    assert.equal(result.state, 'ok', String(refusal));
    assert.deepEqual(result.methods, ['HEAD', 'GET']);
  }
});

test('probeUrl: 404 and 410 are dead without a retry', async () => {
  for (const status of [404, 410]) {
    const result = await probe(status);
    assert.deepEqual([result.state, result.detail, result.methods], ['dead', `HTTP ${status}`, ['HEAD', 'GET']]);
  }
});

test('probeUrl: 401, 403 and 429 are unverified, because bot protection answers like that', async () => {
  for (const status of [401, 403, 429]) {
    const result = await probe(status);
    assert.equal(result.state, 'unverified', String(status));
    assert.equal(result.detail, `HTTP ${status}, the site refuses automated requests`);
    assert.deepEqual(result.methods, ['HEAD', 'GET', 'GET']);
  }
});

test('probeUrl: a site that blocks a browser User-Agent from Node is asked again as list-kit', async () => {
  const result = await probe([403, 403, 200]);
  assert.equal(result.state, 'ok');
  assert.match(result.agents[1], /^Mozilla/);
  assert.match(result.agents[2], /^open-lists-list-kit /);
});

test('probeUrl: a Cloudflare challenge is unverified whatever its status', async () => {
  const challenge = () => new Response(null, { status: 503, headers: { 'cf-mitigated': 'challenge' } });
  const result = await probe(challenge);
  assert.equal(result.state, 'unverified');
  assert.deepEqual(result.methods, ['HEAD', 'GET', 'GET']);
});

test('probeUrl: a 5xx is dead only when it repeats after one retry', async () => {
  const recovered = await probe([503, 503, 200]);
  assert.deepEqual([recovered.state, recovered.methods], ['ok', ['HEAD', 'GET', 'GET']]);
  const down = await probe(503);
  assert.deepEqual([down.state, down.detail, down.methods], ['dead', 'HTTP 503 on two attempts', ['HEAD', 'GET', 'GET']]);
});

test('probeUrl: a timeout or a dropped connection is dead only when it repeats after one retry', async () => {
  assert.equal((await probe([timeout(), timeout(), 200])).state, 'ok');
  const silent = await probe(timeout());
  assert.deepEqual([silent.state, silent.detail], ['dead', 'no answer within 15 s on two attempts']);
  const reset = await probe(networkError('ECONNRESET'));
  assert.deepEqual([reset.state, reset.detail], ['dead', 'ECONNRESET on two attempts']);
});

test('probeUrl: an unknown host or a broken certificate is dead after one request', async () => {
  for (const code of ['ENOTFOUND', 'CERT_HAS_EXPIRED', 'ERR_TLS_CERT_ALTNAME_INVALID']) {
    const result = await probe(networkError(code));
    assert.equal(result.state, 'dead', code);
    assert.deepEqual(result.methods, ['HEAD']);
  }
});

test('probeUrl: any other 4xx is unverified', async () => {
  assert.deepEqual((await probe(451)).state, 'unverified');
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

test('url-dead is an error, url-unverified a warning', async () => {
  assert.deepEqual(await found({}, { [URL_OK]: 404, [API]: HEALTHY }), ['error:url-dead']);
  assert.deepEqual(await found({}, { [URL_OK]: 500, [API]: HEALTHY }), ['error:url-dead']);
  assert.deepEqual(await found({}, { [URL_OK]: networkError('ENOTFOUND'), [API]: HEALTHY }), ['error:url-dead']);
  for (const status of [401, 403, 429]) {
    assert.deepEqual(await found({}, { [URL_OK]: status, [API]: HEALTHY }), ['warning:url-unverified'], String(status));
  }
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
