import { setTimeout as sleep } from 'node:timers/promises';
import { inspectGithubRepository, isGithubRepository, mapLimit, probeUrl } from './network.mjs';
import { urlKey } from './validate.mjs';

const KINDS = [
  ['dead-address', 'Dead address'],
  ['unreachable-address', 'Address that did not answer'],
  ['missing-repository', 'Repository that no longer exists'],
  ['moved-repository', 'Repository that moved'],
  ['archived-repository', 'Archived repository'],
];
// Sites that refuse automated requests answer like this while the page works in a browser.
const BOT_BLOCK = /^HTTP (401|403|429)$/;

async function probeTwice(url, { fetch, retryDelayMs }) {
  const first = await probeUrl(url, { fetch });
  if (first.state === 'ok') return first;
  await sleep(retryDelayMs);
  return probeUrl(url, { fetch });
}

async function surveyEntry(entry, previous, options) {
  const { url, repository } = entry.data;
  const findings = [];
  const add = (kind, target, detail) => findings.push({ kind, slug: entry.slug, file: entry.file, target, detail });
  const addProbe = (target, result) => {
    if (result.state === 'dead') add('dead-address', target, result.detail);
    else if (result.state === 'unverified' && !BOT_BLOCK.test(result.detail)) add('unreachable-address', target, result.detail);
  };

  const github = isGithubRepository(repository);
  const sameAddress = urlKey(url) === urlKey(repository);
  if (!(sameAddress && github)) addProbe(url, await probeTwice(url, options));
  if (repository !== undefined && !github && !sameAddress) addProbe(repository, await probeTwice(repository, options));
  if (!github) return { findings };

  const found = await inspectGithubRepository(repository, options);
  if (found.state === 'missing') {
    add('missing-repository', repository, found.detail);
    return { findings };
  }
  // A rate limit or a server error must not erase numbers collected last week.
  if (found.state === 'unverified') return { findings, stats: previous };

  if (urlKey(`https://github.com/${found.fullName}`) !== urlKey(repository)) {
    add('moved-repository', repository, `now https://github.com/${found.fullName}`);
  }
  if (found.archived) add('archived-repository', repository, 'archived by its owner');
  return { findings, stats: { stars: found.stars, archived: found.archived } };
}

/**
 * Requests every address and GitHub repository of the list.
 * Returns the new stats (slug -> { stars, archived }, GitHub repositories only) and the findings.
 */
export async function surveyList(list, { previousStats, fetch = globalThis.fetch, token, retryDelayMs = 3000 }) {
  const surveyed = await mapLimit(list.entries, (entry) =>
    surveyEntry(entry, previousStats[entry.slug], { fetch, token, retryDelayMs }));
  const stats = {};
  surveyed.forEach((result, index) => {
    if (result.stats) stats[list.entries[index].slug] = result.stats;
  });
  return { stats, findings: surveyed.flatMap((result) => result.findings) };
}

/** Body of the maintenance issue. The same findings always give the same text. */
export function formatFindings(findings) {
  const lines = [
    `The weekly check found ${findings.length} ${findings.length === 1 ? 'problem' : 'problems'} that need a maintainer. Nothing in the list was changed.`,
    '',
  ];
  for (const [kind, title] of KINDS) {
    const group = findings.filter((finding) => finding.kind === kind).sort((a, b) => (a.slug < b.slug ? -1 : 1));
    if (group.length === 0) continue;
    lines.push(`### ${title}`, '');
    for (const finding of group) lines.push(`- [ ] \`${finding.file}\`: ${finding.target} (${finding.detail})`);
    lines.push('');
  }
  lines.push('Fix or remove each entry with a pull request. This issue is rewritten by the next weekly check and closed when nothing is left.', '');
  return lines.join('\n');
}
