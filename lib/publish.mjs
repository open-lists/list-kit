import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadList, readLock, readTags, writeSortedJson } from './list.mjs';
import { buildPayload } from './payload.mjs';
import { CATALOG_HOME, writeReadme } from './readme.mjs';
import { appendSummary, countLevels, printReport } from './report.mjs';
import { validateList } from './validate.mjs';

export const INGEST_PATH = '/api/v1/catalog/ingest/github';
const KEPT_IN_LOCK = new Set(['created', 'updated', 'unchanged', 'linked', 'restored']);
const INGEST_TIMEOUT_MS = 120_000;

/** Repository name and commit that a payload describes. */
export function resolveSource(dir, { repository, commit }, env) {
  const name = repository ?? env.GITHUB_REPOSITORY;
  if (!name) {
    throw new Error('The repository name is unknown. Pass --repository owner/name or set GITHUB_REPOSITORY.');
  }
  return {
    repository: name,
    commit: commit ?? execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  };
}

/**
 * Returns the bearer token for the catalog. Inside GitHub Actions it asks the OIDC provider
 * for a token whose audience is the catalog address; elsewhere it takes CATALOG_TOKEN.
 */
export async function requestToken(env, audience, fetch) {
  const { ACTIONS_ID_TOKEN_REQUEST_URL: url, ACTIONS_ID_TOKEN_REQUEST_TOKEN: bearer } = env;
  if (!url || !bearer) {
    if (env.CATALOG_TOKEN) return env.CATALOG_TOKEN;
    throw new Error(
      'No token for the catalog. In GitHub Actions the job needs "permissions: id-token: write"; ' +
      'for a local trial set CATALOG_TOKEN.');
  }
  const response = await fetch(`${url}&audience=${encodeURIComponent(audience)}`, {
    headers: { Authorization: `Bearer ${bearer}`, Accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`The OIDC provider answered HTTP ${response.status}.`);
  const { value } = await response.json();
  if (!value) throw new Error('The OIDC provider answered without a token.');
  if (env.GITHUB_ACTIONS === 'true') console.log(`::add-mask::${value}`);
  return value;
}

/**
 * Applies the catalog's answer to the previous lock. An entry whose update failed keeps its
 * previous record, because the catalog still shows the earlier version at that address.
 * Returns the new lock and the entries that failed, each with a reason.
 */
export function nextLock(previous, results, slugs) {
  const bySlug = new Map(results.map((result) => [result.slug, result]));
  const lock = {};
  const failures = [];
  for (const slug of slugs) {
    const result = bySlug.get(slug);
    if (result && KEPT_IN_LOCK.has(result.status)) {
      lock[slug] = { id: result.entryId, url: result.url };
      continue;
    }
    if (result?.status === 'hidden') continue;
    failures.push({ slug, error: result ? (result.error ?? `status ${result.status}`) : 'the catalog returned no result' });
    if (Object.hasOwn(previous, slug)) lock[slug] = previous[slug];
  }
  // A deleted entry that the catalog could not hide has no file left, only a failed result.
  for (const result of results) {
    if (result.status === 'failed' && !slugs.includes(result.slug)) {
      failures.push({ slug: result.slug, error: result.error ?? 'status failed' });
    }
  }
  return { lock, failures };
}

function publishSummary(results, failures) {
  const counts = {};
  for (const { status } of results) counts[status] = (counts[status] ?? 0) + 1;
  const lines = ['## Catalog publish', '', '| Status | Entries |', '|---|---|'];
  for (const status of Object.keys(counts).sort()) lines.push(`| ${status} | ${counts[status]} |`);
  if (failures.length > 0) {
    lines.push('', '### Failed entries', '');
    for (const { slug, error } of failures) lines.push(`- \`${slug}\`: ${String(error).replace(/[\r\n<]+/g, ' ')}`);
  }
  return lines.join('\n');
}

/**
 * Validates the list, sends every entry to the catalog, then writes catalog.lock.json and
 * README.md. Returns the process exit code. Neither file is touched unless the catalog
 * answers 2xx with a results array.
 */
export async function publishList(dir, { repository, commit, env = process.env, fetch = globalThis.fetch } = {}) {
  const tags = readTags();
  const list = loadList(dir);
  const { problems, targets } = validateList(list, { tags });
  if (countLevels(problems).errors > 0) {
    printReport(problems, targets.length, env);
    console.error('The list has errors; nothing was sent to the catalog.');
    return 1;
  }

  const catalogUrl = (env.CATALOG_URL || CATALOG_HOME).replace(/\/+$/, '');
  const payload = buildPayload(list, { tags, ...resolveSource(dir, { repository, commit }, env) });
  const token = await requestToken(env, catalogUrl, fetch);

  const response = await fetch(`${catalogUrl}${INGEST_PATH}`, {
    method: 'POST',
    signal: AbortSignal.timeout(INGEST_TIMEOUT_MS),
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': 'open-lists-list-kit',
    },
    body: JSON.stringify(payload),
  });
  const text = await response.text();
  let results;
  try {
    results = JSON.parse(text)?.results;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  if (!response.ok || !Array.isArray(results)) {
    const reason = `The catalog answered HTTP ${response.status}: ${text.slice(0, 500)}`;
    console.error(`${reason}\ncatalog.lock.json and README.md were left as they are.`);
    appendSummary(`## Catalog publish\n\nNothing was published. ${reason.replace(/[\r\n<]+/g, ' ')}`, env);
    return 1;
  }

  const { lock, failures } = nextLock(readLock(dir), results, list.entries.map((entry) => entry.slug));
  writeSortedJson(join(dir, 'catalog.lock.json'), lock);
  writeReadme(dir, list, lock);
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, 'written=true\n');

  const summary = publishSummary(results, failures);
  console.log(summary);
  appendSummary(summary, env);
  return failures.length > 0 ? 1 : 0;
}
