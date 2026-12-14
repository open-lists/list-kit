import { appendFileSync } from 'node:fs';

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

export function countLevels(problems) {
  const errors = problems.filter((problem) => problem.level === 'error').length;
  return { errors, warnings: problems.length - errors };
}

function totals(problems, { entries, icons }) {
  const { errors, warnings } = countLevels(problems);
  const checked = `${entries} ${entries === 1 ? 'entry' : 'entries'}${icons > 0 ? ` and ${plural(icons, 'icon')}` : ''}`;
  return `${plural(errors, 'error')}, ${plural(warnings, 'warning')}, ${checked} checked.`;
}

export function formatText(problems, checked) {
  const blocks = problems.map((problem) =>
    `${problem.file}:${problem.line}  ${problem.level}  ${problem.rule}\n  ${problem.message}\n  Fix: ${problem.fix}\n`);
  return [...blocks, totals(problems, checked)].join('\n');
}

// Workflow command escaping from the actions/toolkit command module. Entry files come
// from pull requests, so an unescaped line break could start a command of its own.
const escapeData = (text) => text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const escapeProperty = (text) => escapeData(text).replace(/:/g, '%3A').replace(/,/g, '%2C');

export function formatAnnotations(problems) {
  return problems.map((problem) =>
    `::${problem.level} file=${escapeProperty(problem.file)},line=${problem.line},title=${escapeProperty(problem.rule)}::` +
    escapeData(`${problem.message} Fix: ${problem.fix}`)).join('\n');
}

const cell = (text) => String(text).replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ').replace(/</g, '&lt;');

export function formatSummary(problems, checked) {
  const lines = ['## Entry check', '', totals(problems, checked), ''];
  if (problems.length > 0) {
    lines.push('| File | Line | Level | Rule | Problem | Fix |', '|---|---|---|---|---|---|');
    for (const problem of problems) {
      lines.push(`| ${[problem.file, problem.line, problem.level, problem.rule, problem.message, problem.fix].map(cell).join(' | ')} |`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

/**
 * Prints the report for a terminal, or as annotations and a run summary inside GitHub Actions.
 * `checked` holds the numbers of checked `entries` and `icons`.
 */
export function printReport(found, checked, env = process.env) {
  const problems = found.toSorted((a, b) => (a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1));
  if (env.GITHUB_ACTIONS === 'true') {
    if (problems.length > 0) console.log(formatAnnotations(problems));
    console.log(totals(problems, checked));
  } else {
    console.log(formatText(problems, checked));
  }
  appendSummary(formatSummary(problems, checked), env);
}

export function appendSummary(markdown, env = process.env) {
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
}
