#!/usr/bin/env node
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { loadValidList, readStats, writeSortedJson } from '../lib/list.mjs';
import { formatFindings, surveyList } from '../lib/maintain.mjs';

// Usage: node bin/maintain.mjs [list-dir] [--report findings.md]
// Requests every address and repository, rewrites stats.json and reports what a maintainer
// has to look at. With --report the findings are written as an issue body. In GitHub Actions
// the step output "findings" holds their count. GITHUB_TOKEN raises the GitHub API rate limit.
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { report: { type: 'string' } },
});
const dir = positionals[0] ?? '.';
const { stats, findings, unverified } = await surveyList(loadValidList(dir), {
  previousStats: readStats(dir),
  token: process.env.GITHUB_TOKEN,
});

writeSortedJson(join(dir, 'stats.json'), stats);
const report = formatFindings(findings);
if (values.report) writeFileSync(values.report, report);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `findings=${findings.length}\n`);
console.log(findings.length > 0 ? report : 'No dead addresses or archived repositories.');
for (const { file, target, detail } of unverified) {
  console.log(`Cannot be checked automatically: ${file} ${target} (${detail})`);
}
