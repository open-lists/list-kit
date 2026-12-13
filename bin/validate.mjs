#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { loadList, readTags } from '../lib/list.mjs';
import { checkNetwork } from '../lib/network.mjs';
import { countLevels, printReport } from '../lib/report.mjs';
import { validateList } from '../lib/validate.mjs';

const USAGE = `Usage: node bin/validate.mjs [list-dir] [options]

  --changed <file>         check only the paths listed in <file> (one per line or NUL-separated,
                           relative to the list root), as a pull request check does
  --outside-contributor    with --changed: allow only entries/*.json and at most 3 entries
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

const changed = args.values.changed
  ? readFileSync(args.values.changed, 'utf8').split(/[\0\r\n]+/).filter(Boolean).map((path) => path.replaceAll('\\', '/'))
  : null;

const list = loadList(args.positionals[0] ?? '.');
const { problems, targets } = validateList(list, {
  tags: readTags(args.values.tags),
  changed,
  outsideContributor: args.values['outside-contributor'],
});

if (args.values.network) {
  // An entry that fails the offline checks may lack the fields the network checks read.
  const broken = new Set(problems.filter((problem) => problem.level === 'error').map((problem) => problem.file));
  const sound = targets.filter((entry) => !broken.has(entry.file));
  problems.push(...await checkNetwork(sound, { token: process.env.GITHUB_TOKEN }));
}

printReport(problems, targets.length);
process.exitCode = countLevels(problems).errors > 0 ? 1 : 0;
