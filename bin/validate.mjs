#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { loadList, readCategories, readTags } from '../lib/list.mjs';
import { checkNetwork } from '../lib/network.mjs';
import { countLevels, printReport } from '../lib/report.mjs';
import { validateList } from '../lib/validate.mjs';

const USAGE = `Usage: node bin/validate.mjs [list-dir] [options]

  --changed <file>         check only the paths listed in <file> (one per line or NUL-separated,
                           relative to the list root), as a pull request check does
  --outside-contributor    with --changed: allow only entries/*.json, descriptions/*.md, icons/*.png
                           and images/*/*, for at most 3 entries; all files of an entry count as one
  --network                also request every address and the GitHub API (uses GITHUB_TOKEN if set)
  --tags <file>            tag list to use instead of list-kit data/tags.json

Exit code 0 means no errors, 1 means errors were found, 2 means the command could not run.`;

let args;
try {
  args = parseArgs({
    allowPositionals: true,
    options: {
      changed: { type: 'string' },
      'outside-contributor': { type: 'boolean', default: false },
      network: { type: 'boolean', default: false },
      tags: { type: 'string' },
      help: { type: 'boolean', default: false },
    },
  });
} catch (error) {
  console.error(`${error.message}\n\n${USAGE}`);
  process.exit(2);
}
if (args.values.help) {
  console.log(USAGE);
  process.exit(0);
}
if (args.positionals.length > 1 || (args.values['outside-contributor'] && !args.values.changed)) {
  console.error(USAGE);
  process.exit(2);
}

// Git allows line breaks and backslashes in file names. The NUL-separated form comes from
// `git diff -z` and is taken literally, so such a name cannot pass for several allowed ones.
function readPaths(file) {
  const text = readFileSync(file, 'utf8');
  const paths = text.includes('\0') ? text.split('\0') : text.replaceAll('\\', '/').split(/\r?\n/);
  return paths.filter(Boolean);
}

const changed = args.values.changed ? readPaths(args.values.changed) : null;

const list = loadList(args.positionals[0] ?? '.');
const { problems, targets, descriptions, icons, images } = validateList(list, {
  tags: readTags(args.values.tags),
  categories: readCategories(),
  changed,
  outsideContributor: args.values['outside-contributor'],
});

if (args.values.network) {
  // An entry that fails the offline checks may lack the fields the network checks read.
  const broken = new Set(problems.filter((problem) => problem.level === 'error').map((problem) => problem.file));
  const sound = targets.filter((entry) => !broken.has(entry.file));
  problems.push(...await checkNetwork(sound, { token: process.env.GITHUB_TOKEN }));
}

printReport(problems, { entries: targets.length, descriptions: descriptions.length, icons: icons.length, images: images.length });
process.exitCode = countLevels(problems).errors > 0 ? 1 : 0;
