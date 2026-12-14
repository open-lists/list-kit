#!/usr/bin/env node
import { cpSync, existsSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { KIT_ROOT, loadValidList, readCategories, readSchema } from '../lib/list.mjs';
import { writeReadme } from '../lib/readme.mjs';
import { validateSchema } from '../lib/schema.mjs';

const USAGE = `Usage: node bin/new-list.mjs <dir> --title <title> --tagline <sentence> --category <cat_code> [--open-source]

Creates the skeleton of a list repository in <dir>, whose name must start with "awesome-".
--category is the default category code in the catalog, one of list-kit data/categories.json. --open-source sets requiresOpenSource.
The list starts with one section, "general"; edit list.json to add the real ones.`;

const fail = (message) => {
  console.error(`${message}\n\n${USAGE}`);
  process.exit(2);
};

let args;
try {
  args = parseArgs({
    allowPositionals: true,
    options: {
      title: { type: 'string' },
      tagline: { type: 'string' },
      category: { type: 'string' },
      'open-source': { type: 'boolean', default: false },
    },
  });
} catch (error) {
  fail(error.message);
}
const { values, positionals: [target] } = args;
if (!target || !values.title || !values.tagline || !values.category) fail('A required argument is missing.');
if (!/^awesome-[a-z0-9]+(-[a-z0-9]+)*$/.test(basename(resolve(target)))) {
  fail('The directory name must be "awesome-" followed by lowercase words joined with hyphens.');
}
if (!Object.hasOwn(readCategories(), values.category)) {
  fail(`${values.category} is not in data/categories.json.`);
}
if (existsSync(target) && readdirSync(target).length > 0) fail(`${target} already exists and is not empty.`);

const settings = {
  $schema: 'https://raw.githubusercontent.com/open-lists/list-kit/main/schema/list.schema.json',
  title: values.title,
  tagline: values.tagline,
  requiresOpenSource: values['open-source'],
  catalogCategory: values.category,
  sections: [{ id: 'general', title: 'General' }],
};
const problems = validateSchema(readSchema('list'), settings);
if (problems.length > 0) fail(problems.map((problem) => `${problem.message} ${problem.fix}`).join('\n'));

cpSync(join(KIT_ROOT, 'templates'), target, { recursive: true });
writeFileSync(join(target, 'list.json'), `${JSON.stringify(settings, null, 2)}\n`);
writeReadme(target, loadValidList(target), {});
console.log(`Created ${target}. Edit the sections in list.json, then add entries/<slug>.json files and, where a project has an icon, icons/<slug>.png.`);
