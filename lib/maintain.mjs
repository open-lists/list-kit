import { inspectGithubRepository, isGithubRepository, mapLimit, probeUrl } from './network.mjs';
import { urlKey } from './validate.mjs';

const KINDS = [
  ['dead-address', 'Dead address'],
  ['missing-repository', 'Repository that no longer exists'],
  ['moved-repository', 'Repository that moved'],
  ['archived-repository', 'Archived repository'],
];

async function surveyEntry(entry, previous, options) {
  const { url, repository } = entry.data;
  const findings = [];
  const unverified = [];
  const add = (kind, target, detail) => findings.push({ kind, slug: entry.slug, file: entry.file, target, detail });
  const probe = async (target) => {
    const result = await probeUrl(target, options);
    if (result.state === 'dead') add('dead-address', target, result.detail);
    // A site that refuses automated requests is not a finding; it would reopen the issue every week.
    else if (result.state === 'unverified') unverified.push({ file: entry.file, target, detail: result.detail });
  };

  const github = isGithubRepository(repository);
  const sameAddress = urlKey(url) === urlKey(repository);
  if (!(sameAddress && github)) await probe(url);
  if (repository !== undefined && !github && !sameAddress) await probe(repository);
  if (!github) return { findings, unverified };

  const found = await inspectGithubRepository(repository, options);
  if (found.state === 'missing') {
    add('missing-repository', repository, found.detail);
    return { findings, unverified };
  }
  // A rate limit or a server error must not erase numbers collected last week.
  if (found.state === 'unverified') return { findings, unverified, stats: previous };

  if (urlKey(`https://github.com/${found.fullName}`) !== urlKey(repository)) {
    add('moved-repository', repository, `now https://github.com/${found.fullName}`);
  }
  if (found.archived) add('archived-repository', repository, 'archived by its owner');
  return { findings, unverified, stats: { stars: found.stars, archived: found.archived } };
}

/**
 * Requests every address and GitHub repository of the list. Returns the new stats
 * (slug -> { stars, archived }, GitHub repositories only), the findings for the issue and
 * the addresses that could not be checked automatically.
 */
export async function surveyList(list, { previousStats, fetch = globalThis.fetch, token, retryDelayMs }) {
  const surveyed = await mapLimit(list.entries, (entry) =>
    surveyEntry(entry, previousStats[entry.slug], { fetch, token, retryDelayMs }));
  const stats = {};
  surveyed.forEach((result, index) => {
    if (result.stats) stats[list.entries[index].slug] = result.stats;
  });
  return {
    stats,
    findings: surveyed.flatMap((result) => result.findings),
    unverified: surveyed.flatMap((result) => result.unverified),
  };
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
