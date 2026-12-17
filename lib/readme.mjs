import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readStats } from './list.mjs';

export const CATALOG_HOME = 'https://katalog.nks-hub.cz';
// From this many listed entries on, shields.io badges give way to numbers from stats.json.
export const BADGE_LIMIT = 40;

const AWESOME_BADGE = '[![Awesome](https://awesome.re/badge.svg)](https://awesome.re)';

const escapeText = (text) => text.replace(/[\\`*_[\]<>|]/g, '\\$&');

/** Anchor GitHub derives from a heading; repeated headings get -1, -2, ... */
function anchorFactory() {
  const used = new Map();
  return (title) => {
    const base = title.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
    const count = used.get(base) ?? 0;
    used.set(base, count + 1);
    return count === 0 ? base : `${base}-${count}`;
  };
}

function starsBadge(repository) {
  const { host, pathname } = new URL(repository);
  const path = pathname.replace(/^\//, '');
  if (host === 'github.com') return `https://img.shields.io/github/stars/${path}?style=flat`;
  if (host === 'gitlab.com') return `https://img.shields.io/gitlab/stars/${path}?style=flat`;
  return `https://img.shields.io/gitea/stars/${path}?gitea_url=${encodeURIComponent(`https://${host}`)}&style=flat`;
}

function entryLine(entry, lock, stats, useBadges) {
  const { name, description, url, repository } = entry.data;
  // The catalog may know an entry and still have no public page for it; the name then links to the website.
  const page = lock[entry.slug].url;
  const parts = [`[${escapeText(name)}](${page ?? url}) - ${escapeText(description)}`];
  if (page && url !== repository) parts.push(`[web](${url})`);
  if (repository) {
    const stars = stats[entry.slug]?.stars;
    // awesome-lint wants a description to end with punctuation, a link or an image, so the number stays in the link.
    let repo = `[repo${!useBadges && stars !== undefined ? ` \u2605 ${stars}` : ''}](${repository})`;
    if (useBadges) repo += ` ![stars](${starsBadge(repository)})`;
    parts.push(repo);
  }
  return `- ${parts.join(' \u00B7 ')}`;
}

/**
 * Renders README.md of a list. Only entries present in the lock are listed, because the
 * entry name links to its catalog page. The output depends on its arguments alone.
 */
export function renderReadme({ settings, entries, lock, stats }) {
  const listed = entries
    .filter((entry) => Object.hasOwn(lock, entry.slug))
    .sort((a, b) => {
      const left = a.data.name.toLowerCase();
      const right = b.data.name.toLowerCase();
      return left === right ? (a.slug < b.slug ? -1 : 1) : left < right ? -1 : 1;
    });
  const useBadges = listed.length < BADGE_LIMIT;
  const anchor = anchorFactory();
  anchor(settings.title);
  anchor('Contents');

  const sections = settings.sections
    .map((section) => ({ section, items: listed.filter((entry) => entry.data.section === section.id) }))
    .filter(({ items }) => items.length > 0);

  const lines = [
    `# ${settings.title} ${AWESOME_BADGE}`,
    '',
    `> ${settings.tagline}`,
    '',
    `![Entries](https://img.shields.io/badge/entries-${listed.length}-blue) ` +
      '[![License: CC0-1.0](https://img.shields.io/badge/license-CC0--1.0-lightgrey)](LICENSE)',
    '',
  ];
  if (settings.scope) lines.push(settings.scope, '');

  lines.push('## Contents', '');
  for (const { section } of sections) lines.push(`- [${escapeText(section.title)}](#${anchor(section.title)})`);
  lines.push('');

  for (const { section, items } of sections) {
    lines.push(`## ${section.title}`, '');
    if (section.description) lines.push(section.description, '');
    for (const entry of items) lines.push(entryLine(entry, lock, stats, useBadges));
    lines.push('');
  }

  lines.push(
    '## Contributing',
    '',
    'One project is one JSON file in `entries/`. [CONTRIBUTING.md](CONTRIBUTING.md) explains how to propose one, and [AGENTS.md](AGENTS.md) holds the file format and the rules for people and coding agents.',
    'This README is generated after every merge, so changes made to it by hand are overwritten.',
    '',
    `Every entry is also published in the [NKS Hub catalog](${CATALOG_HOME}), and each project name above links to its catalog page.`,
    '',
    'The list data is dedicated to the public domain under CC0 1.0. Icons and images belong to their projects; CC0 does not cover them.',
    '',
  );
  return lines.join('\n');
}

export function writeReadme(dir, list, lock) {
  writeFileSync(join(dir, 'README.md'),
    renderReadme({ settings: list.settings.data, entries: list.entries, lock, stats: readStats(dir) }));
}
