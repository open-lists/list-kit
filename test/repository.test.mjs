import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { KIT_ROOT, readCategories, readSchema, readTags } from '../lib/list.mjs';

const SHARED = join(KIT_ROOT, '.github', 'workflows');
const CALLERS = join(KIT_ROOT, 'templates', '.github', 'workflows');
const workflow = (dir, name) => readFileSync(join(dir, `${name}.yml`), 'utf8');
const allWorkflows = [SHARED, CALLERS].flatMap((dir) =>
  readdirSync(dir).map((name) => ({ name: join(dir, name), text: readFileSync(join(dir, name), 'utf8') })));

/** Lines of `run: |` scripts, where an expression would be pasted into shell code. */
function runScriptLines(text) {
  const lines = [];
  let indent = null;
  for (const line of text.split('\n')) {
    const depth = line.search(/\S/);
    if (indent !== null && (depth > indent || depth === -1)) {
      lines.push(line);
      continue;
    }
    indent = /^\s*(- )?run: \|/.test(line) ? depth : null;
    if (indent === null && /^\s*(- )?run: /.test(line)) lines.push(line);
  }
  return lines;
}

test('tags.json: codes fit the entry schema and are sorted', () => {
  const tags = readTags();
  const pattern = new RegExp(readSchema('entry').properties.tags.items.pattern);
  const codes = Object.keys(tags);
  assert.ok(codes.length > 50);
  for (const code of codes) {
    assert.match(code, pattern);
    // The catalog refuses a whole run with a code of one character.
    assert.ok(code.length >= 2 && code.length <= 40, code);
    assert.equal(typeof tags[code], 'string');
    assert.ok(tags[code].trim().length > 0, code);
  }
  assert.deepEqual(codes, codes.toSorted());
});

test('categories.json: codes fit the schemas and are sorted, and no tag repeats a category name', () => {
  const categories = readCategories();
  const codes = Object.keys(categories);
  for (const schema of [readSchema('entry'), readSchema('list')]) {
    const pattern = new RegExp(schema.properties.catalogCategory.pattern);
    for (const code of codes) assert.match(code, pattern);
  }
  assert.deepEqual(codes, codes.toSorted());

  const names = new Set(Object.values(categories).map((name) => name.toLowerCase()));
  assert.deepEqual(Object.values(readTags()).filter((name) => names.has(name.toLowerCase())), []);
});

test('workflows: every action is pinned to a full commit SHA', () => {
  for (const { name, text } of allWorkflows) {
    for (const [, target] of text.matchAll(/^\s*(?:- )?uses: (\S+)/gm)) {
      if (target.startsWith('open-lists/list-kit/.github/workflows/')) continue;
      assert.match(target, /^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/, `${name}: ${target}`);
    }
  }
});

test('workflows: no expression is pasted into a shell script', () => {
  for (const { name, text } of allWorkflows) {
    for (const line of runScriptLines(text)) assert.equal(line.includes('${{'), false, `${name}: ${line.trim()}`);
  }
});

test('workflows: a one-line run command holds no ": ", which YAML would read as a mapping', () => {
  for (const { name, text } of allWorkflows) {
    for (const [, command] of text.matchAll(/^\s*(?:- )?run: (?!\|)(.+)$/gm)) {
      assert.equal(command.includes(': '), false, `${name}: ${command}`);
    }
  }
});

test('workflows: pull_request_target is never used', () => {
  for (const { name, text } of allWorkflows) assert.equal(text.includes('pull_request_target'), false, name);
});

test('check: read-only token on pull_request, credentials not kept', () => {
  const shared = workflow(SHARED, 'check');
  assert.match(shared, /^permissions:\n {2}contents: read\n\n/m);
  assert.equal(/id-token|contents: write|secrets\./.test(shared), false);
  assert.match(shared, /persist-credentials: false/);
  const caller = workflow(CALLERS, 'check');
  assert.match(caller, /^on:\n {2}pull_request:\n\n/m);
  assert.match(caller, /^permissions:\n {2}contents: read\n\n/m);
  assert.match(caller, /uses: open-lists\/list-kit\/\.github\/workflows\/check\.yml@main/);
});

test('publish: main only, one run per repository, never started by the bot', () => {
  const shared = workflow(SHARED, 'publish');
  assert.match(shared, /^permissions:\n {2}contents: write\n {2}id-token: write\n\n/m);
  assert.match(shared, /if: github\.ref == 'refs\/heads\/main' && github\.actor != 'github-actions\[bot\]'/);
  assert.match(shared, /concurrency:\n {6}group: publish-\$\{\{ github\.repository \}\}\n {6}cancel-in-progress: false/);
  assert.match(shared, /ref: main/);

  const caller = workflow(CALLERS, 'publish');
  assert.match(caller, /push:\n {4}branches: \[main\]\n {4}paths:\n {6}- entries\/\*\*\n {6}- descriptions\/\*\*\n {6}- icons\/\*\*\n {6}- images\/\*\*\n {6}- list\.json\n/);
  assert.match(caller, /permissions:\n {6}contents: write\n {6}id-token: write\n/);
  // The catalog checks job_workflow_ref against this path at refs/heads/main.
  assert.match(caller, /uses: open-lists\/list-kit\/\.github\/workflows\/publish\.yml@main/);
});

test('the bot commits as github-actions[bot] and only the files it is given', () => {
  const script = readFileSync(join(KIT_ROOT, 'bin', 'commit-as-bot.sh'), 'utf8');
  assert.match(script, /git config user\.name "github-actions\[bot\]"/);
  assert.match(script, /git add -- "\$@"/);
  assert.match(workflow(SHARED, 'publish'), /commit-as-bot\.sh" "[^"]+" catalog\.lock\.json README\.md/);
  assert.match(workflow(SHARED, 'maintain'), /commit-as-bot\.sh" "[^"]+" stats\.json README\.md/);
});
