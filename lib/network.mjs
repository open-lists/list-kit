import { setTimeout as sleep } from 'node:timers/promises';
import { problemAt, urlKey } from './validate.mjs';

const USER_AGENT = 'open-lists-list-kit (+https://github.com/open-lists/list-kit)';
// Some sites answer 403 to anything that does not look like a browser. Others spot a browser
// User-Agent sent by Node and block that instead, so a refused request is repeated as TOOL_HEADERS.
const TOOL_HEADERS = { 'User-Agent': USER_AGENT, Accept: 'text/html,*/*;q=0.8' };
const BROWSER_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};
const TIMEOUT_MS = 15_000;
const PARALLEL = 6;
const GITHUB_REPOSITORY = /^https:\/\/github\.com\/([^/]+)\/([^/]+)$/i;
const TLS_ERROR = /^(CERT_|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_GET_ISSUER_CERT|ERR_TLS_CERT_ALTNAME_INVALID)/;

/** Runs `work` over `items`, at most PARALLEL at a time, and keeps the input order. */
export async function mapLimit(items, work) {
  const results = new Array(items.length);
  let next = 0;
  const runner = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, items.length) }, runner));
  return results;
}

async function request(url, method, fetch, headers = BROWSER_HEADERS) {
  let response;
  try {
    response = await fetch(url, {
      method,
      redirect: 'follow',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers,
    });
  } catch (error) {
    const code = error.cause?.code ?? '';
    if (code === 'ENOTFOUND') return { state: 'dead', detail: 'the host name does not resolve', settled: true };
    if (TLS_ERROR.test(code)) return { state: 'dead', detail: `TLS certificate error ${code}`, settled: true };
    const detail = error.name === 'TimeoutError' ? `no answer within ${TIMEOUT_MS / 1000} s` : (code || error.message);
    return { state: 'dead', detail, transient: true };
  }
  await response.body?.cancel();
  const { status } = response;
  if (response.ok) return { state: 'ok', detail: `HTTP ${status}` };
  // Cloudflare marks its bot challenge with this header, whatever the status.
  if ([401, 403, 429].includes(status) || response.headers.get('cf-mitigated') === 'challenge') {
    return { state: 'unverified', detail: `HTTP ${status}, the site refuses automated requests`, refused: true };
  }
  if (status === 404 || status === 410) return { state: 'dead', detail: `HTTP ${status}` };
  if (status >= 500) return { state: 'dead', detail: `HTTP ${status}`, transient: true };
  return { state: 'unverified', detail: `HTTP ${status}` };
}

/**
 * Requests an address the way a browser would, HEAD first and GET when HEAD does not succeed.
 * A refused GET is tried once more under the tool's own User-Agent.
 * "ok" is 2xx after redirects. "dead" is 404, 410, an unknown host, a broken certificate, or
 * a 5xx, timeout or connection failure that repeats after one retry. "unverified" is 401, 403,
 * 429, a Cloudflare challenge or another 4xx: the page may well open in a browser.
 */
export async function probeUrl(url, { fetch, retryDelayMs = 3000 }) {
  const head = await request(url, 'HEAD', fetch);
  if (head.state === 'ok' || head.settled) return { state: head.state, detail: head.detail };

  let result = await request(url, 'GET', fetch);
  if (result.refused) {
    const plain = await request(url, 'GET', fetch, TOOL_HEADERS);
    if (plain.state === 'ok') result = plain;
  }
  if (result.transient) {
    await sleep(retryDelayMs);
    result = await request(url, 'GET', fetch);
    if (result.transient) result.detail += ' on two attempts';
  }
  return { state: result.state, detail: result.detail };
}

/**
 * Reads a repository from the GitHub REST API.
 * state "ok" carries fullName, archived, license (SPDX id or null) and stars;
 * "missing" is a 404; "unverified" covers rate limits and server errors.
 */
export async function inspectGithubRepository(repository, { fetch, token }) {
  const [, owner, name] = GITHUB_REPOSITORY.exec(repository);
  const headers = {
    'User-Agent': USER_AGENT,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  let response;
  try {
    response = await fetch(`https://api.github.com/repos/${owner}/${name}`, {
      headers,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    return { state: 'unverified', detail: error.cause?.code ?? error.message };
  }
  if (response.status === 404) {
    await response.body?.cancel();
    return { state: 'missing', detail: 'HTTP 404' };
  }
  if (!response.ok) {
    await response.body?.cancel();
    const limited = response.headers.get('x-ratelimit-remaining') === '0';
    return { state: 'unverified', detail: limited ? 'GitHub API rate limit reached' : `GitHub API answered HTTP ${response.status}` };
  }
  const body = await response.json();
  return {
    state: 'ok',
    fullName: body.full_name,
    archived: body.archived === true,
    license: body.license?.spdx_id ?? null,
    stars: body.stargazers_count,
  };
}

export function isGithubRepository(repository) {
  return typeof repository === 'string' && GITHUB_REPOSITORY.test(repository);
}

// GitHub reports GPL-3.0 where a project writes GPL-3.0-only or GPL-3.0-or-later.
const licenseKey = (id) => id.toLowerCase().replace(/-(only|or-later)$/, '');

async function checkEntry(entry, options) {
  const { url, repository, license } = entry.data;
  const problems = [];
  const add = (property, rule, level, message, fix) =>
    problems.push(problemAt(entry, property, rule, message, fix, level));
  const reportProbe = (property, result) => {
    if (result.state === 'dead') {
      add(property, 'url-dead', 'error', `${JSON.stringify(property)} does not answer: ${result.detail}.`,
        'Check the address in a browser and correct it.');
    } else if (result.state === 'unverified') {
      add(property, 'url-unverified', 'warning', `${JSON.stringify(property)} cannot be checked automatically: ${result.detail}.`,
        'Nothing to fix if the address opens in a browser; a maintainer checks it by hand.');
    }
  };

  const sameAddress = urlKey(url) === urlKey(repository);
  if (!(sameAddress && isGithubRepository(repository))) reportProbe('url', await probeUrl(url, options));
  if (repository === undefined) return problems;
  if (!isGithubRepository(repository)) {
    if (!sameAddress) reportProbe('repository', await probeUrl(repository, options));
    return problems;
  }

  const found = await inspectGithubRepository(repository, options);
  if (found.state === 'missing') {
    add('repository', 'repository-missing', 'error', 'The repository does not exist on GitHub or is private.',
      'Correct the address; the repository must be public.');
  } else if (found.state === 'unverified') {
    add('repository', 'repository-unverified', 'warning', `The repository could not be checked: ${found.detail}.`,
      'Run the check again later.');
  } else {
    if (urlKey(`https://github.com/${found.fullName}`) !== urlKey(repository)) {
      add('repository', 'repository-moved', 'error', `The repository moved to https://github.com/${found.fullName}.`,
        'Use the new address.');
    }
    if (found.archived) {
      add('repository', 'repository-archived', 'error', 'The repository is archived.',
        'Archived projects are not accepted; propose a maintained fork or successor instead.');
    }
    if (found.license === null || found.license === 'NOASSERTION') {
      add('license', 'license-unverified', 'warning', 'The licence cannot be verified automatically: GitHub does not recognise it.',
        'Nothing to fix if the repository states this licence; a maintainer checks it by hand.');
    } else if (licenseKey(found.license) !== licenseKey(license)) {
      add('license', 'license-mismatch', 'error',
        `"license" is ${JSON.stringify(license)}, but GitHub reports ${found.license} for the repository.`,
        `Set "license" to "${found.license}".`);
    }
  }
  return problems;
}

/**
 * Checks that the addresses of the given entries answer and that GitHub repositories exist,
 * are not archived and carry the declared licence. Entries must already pass the schema.
 */
export async function checkNetwork(entries, { fetch = globalThis.fetch, token, retryDelayMs } = {}) {
  const found = await mapLimit(entries, (entry) => checkEntry(entry, { fetch, token, retryDelayMs }));
  return found.flat();
}
