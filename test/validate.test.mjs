import assert from 'node:assert/strict';
import test from 'node:test';
import { checkDescription, urlKey, validateList } from '../lib/validate.mjs';

const CATEGORIES = {
  cat_development: 'Development', cat_development_cli: 'Command line', cat_games: 'Games', cat_maps: 'Maps', cat_maps_weather: 'Weather',
};
const SETTINGS = {
  title: 'Awesome Sample',
  tagline: 'Sample projects used by the tests.',
  requiresOpenSource: false,
  catalogCategory: 'cat_development',
  sections: [{ id: 'tools', title: 'Tools' }, { id: 'apps', title: 'Apps' }],
};
const ENTRY = {
  name: 'Alpha Tool',
  url: 'https://alpha.example.org/',
  repository: 'https://github.com/example-org/alpha-tool',
  description: 'Command-line tool that converts CSV files to JSON.',
  kind: 'software',
  section: 'tools',
  tags: ['json', 'php'],
  license: 'MIT',
};

const document = (file, data) => ({ file, text: JSON.stringify(data, null, 2), data });

function makeList(entries, settings = {}) {
  return {
    settings: document('list.json', { ...SETTINGS, ...settings }),
    entries: Object.entries(entries).map(([slug, data]) => ({ slug, ...document(`entries/${slug}.json`, data) })),
    descriptions: [],
    icons: [],
    images: [],
    strays: [],
  };
}

const problemsOf = (list, options = {}) => validateList(list, { categories: CATEGORIES, ...options }).problems;
const rulesOf = (list, options) => problemsOf(list, options).map((problem) => problem.rule);
const entryRules = (changes, settings) => rulesOf(makeList({ alpha: { ...ENTRY, ...changes } }, settings));
const without = (field) => {
  const { [field]: removed, ...rest } = ENTRY;
  return rest;
};

test('a complete entry has no problems', () => {
  assert.deepEqual(entryRules({}), []);
});

test('slug: lowercase words joined by single hyphens, at most 60 characters', () => {
  for (const slug of ['alpha', 'a1-b2-c3', 'a'.repeat(60)]) {
    assert.deepEqual(rulesOf(makeList({ [slug]: ENTRY })), [], slug);
  }
  for (const slug of ['Alpha', 'alpha_tool', 'alpha--tool', '-alpha', 'alpha.tool', 'a'.repeat(61)]) {
    assert.deepEqual(rulesOf(makeList({ [slug]: ENTRY })), ['slug'], slug);
  }
});

test('json: a file that does not parse is reported with the line of the error', () => {
  const text = '{\n  "name": "Alpha Tool",\n  "url": \n}\n';
  let error;
  try {
    JSON.parse(text);
  } catch (caught) {
    error = caught;
  }
  const list = makeList({});
  list.entries.push({ slug: 'alpha', file: 'entries/alpha.json', text, error });
  const [problem] = problemsOf(list);
  assert.equal(problem.rule, 'json');
  assert.equal(problem.line, 4);
});

test('json: a byte order mark gets its own message', () => {
  const text = `\uFEFF${JSON.stringify(ENTRY)}`;
  const list = makeList({});
  list.entries.push({ slug: 'alpha', file: 'entries/alpha.json', text, error: new SyntaxError('Unexpected token') });
  assert.match(problemsOf(list)[0].message, /byte order mark/);
});

test('schema: required fields', () => {
  for (const field of ['name', 'url', 'description', 'kind', 'section', 'tags']) {
    assert.deepEqual(rulesOf(makeList({ alpha: without(field) })), ['schema'], field);
  }
  assert.deepEqual(rulesOf(makeList({ alpha: without('repository') })), []);
});

test('schema: name is 2 to 80 characters', () => {
  assert.deepEqual(entryRules({ name: 'Go' }), []);
  assert.deepEqual(entryRules({ name: 'G' }), ['schema']);
  assert.deepEqual(entryRules({ name: 'n'.repeat(81) }), ['schema']);
});

test('schema: url must be an https address', () => {
  assert.deepEqual(entryRules({ url: 'http://alpha.example.org/' }), ['schema']);
  assert.deepEqual(entryRules({ url: 'alpha.example.org' }), ['schema']);
});

test('schema: repository must be owner/name on a supported forge', () => {
  for (const repository of ['https://gitlab.com/example-org/alpha', 'https://codeberg.org/example-org/alpha']) {
    assert.deepEqual(entryRules({ repository }), [], repository);
  }
  for (const repository of [
    'https://github.com/example-org',
    'https://github.com/example-org/alpha/',
    'https://bitbucket.org/example-org/alpha',
  ]) {
    assert.deepEqual(entryRules({ repository }), ['schema'], repository);
  }
});

test('schema: description length is 30 to 200 characters', () => {
  const sentence = (length) => `${'a'.repeat(length - 1)}.`;
  assert.deepEqual(entryRules({ description: sentence(30) }), []);
  assert.deepEqual(entryRules({ description: sentence(200) }), []);
  assert.deepEqual(entryRules({ description: sentence(29) }), ['schema']);
  assert.deepEqual(entryRules({ description: sentence(201) }), ['schema']);
});

test('schema: kind, platforms and unknown fields', () => {
  assert.deepEqual(entryRules({ kind: 'service' }), []);
  assert.deepEqual(entryRules({ kind: 'app' }), ['schema']);
  assert.deepEqual(entryRules({ platforms: ['web', 'self-hosted'] }), []);
  assert.deepEqual(entryRules({ platforms: ['amiga'] }), ['schema']);
  assert.deepEqual(entryRules({ stars: 5 }), ['schema']);
  assert.deepEqual(entryRules({ $schema: 'https://example.org/entry.schema.json' }), []);
});

test('schema: 2 to 6 distinct tags', () => {
  assert.deepEqual(entryRules({ tags: ['json'] }), ['schema']);
  assert.deepEqual(entryRules({ tags: ['json', 'json'] }), ['schema']);
  const seven = ['aa', 'bb', 'cc', 'dd', 'ee', 'ff', 'gg'];
  const list = (count) => makeList({ alpha: { ...ENTRY, tags: seven.slice(0, count) } });
  assert.deepEqual(problemsOf(list(6)), []);
  assert.deepEqual(rulesOf(list(7)), ['schema']);
});

test('schema: license is required together with repository', () => {
  assert.deepEqual(rulesOf(makeList({ alpha: without('license') })), ['schema']);
  const { repository, license, ...neither } = ENTRY;
  assert.deepEqual(rulesOf(makeList({ alpha: neither })), []);
});

test('section: the id must exist in list.json', () => {
  assert.deepEqual(entryRules({ section: 'apps' }), []);
  const [problem] = problemsOf(makeList({ alpha: { ...ENTRY, section: 'games' } }));
  assert.equal(problem.rule, 'section');
  assert.match(problem.fix, /tools, apps/);
});

test('tag: a code missing from data/tags.json passes, one the catalog would refuse does not', () => {
  assert.deepEqual(entryRules({ tags: ['php', 'cobol'] }), []);
  assert.deepEqual(entryRules({ tags: ['home-automation', 'web3'] }), []);
  for (const code of ['Cobol', 'home_automation', 'home--automation', '3d-printing', 'a'.repeat(41)]) {
    assert.deepEqual(entryRules({ tags: ['php', code] }), ['schema'], code);
  }
  const [problem] = problemsOf(makeList({ alpha: { ...ENTRY, tags: ['php', 'c'] } }));
  assert.equal(problem.rule, 'tag');
  assert.match(problem.message, /"c"/);
});

test('urlKey ignores host case, trailing slashes and, on forges, path case and .git', () => {
  assert.equal(urlKey('https://Alpha.Example.org/'), urlKey('https://alpha.example.org'));
  assert.equal(urlKey('https://alpha.example.org/docs/'), urlKey('https://alpha.example.org/docs'));
  assert.notEqual(urlKey('https://alpha.example.org/Docs'), urlKey('https://alpha.example.org/docs'));
  assert.equal(urlKey('https://GitHub.com/Example-Org/Alpha.git'), urlKey('https://github.com/example-org/alpha'));
  assert.notEqual(urlKey('https://alpha.example.org/?id=1'), urlKey('https://alpha.example.org/?id=2'));
  assert.equal(urlKey('no address'), null);
  assert.equal(urlKey(undefined), null);
});

test('duplicate: the same url or repository in two entries is reported once, on the later slug', () => {
  const other = { ...ENTRY, url: 'https://beta.example.org/', repository: 'https://github.com/example-org/beta' };
  assert.deepEqual(rulesOf(makeList({ alpha: ENTRY, beta: other })), []);

  const sameUrl = problemsOf(makeList({ alpha: ENTRY, beta: { ...other, url: 'https://ALPHA.example.org' } }));
  assert.deepEqual(sameUrl.map((problem) => [problem.file, problem.rule]), [['entries/beta.json', 'duplicate']]);
  assert.match(sameUrl[0].message, /"url" is already listed by entries\/alpha\.json/);

  const sameRepository = problemsOf(makeList({
    alpha: ENTRY,
    beta: { ...other, repository: 'https://github.com/Example-Org/Alpha-Tool' },
  }));
  assert.match(sameRepository[0].message, /"repository" is already listed/);
});

test('duplicate: the url of one entry equal to the repository of another', () => {
  const list = makeList({
    alpha: ENTRY,
    beta: { ...ENTRY, url: 'https://github.com/example-org/alpha-tool', repository: 'https://github.com/example-org/alpha-tool' },
  });
  assert.deepEqual(problemsOf(list).map((problem) => [problem.file, problem.rule]), [['entries/beta.json', 'duplicate']]);
});

test('duplicate: a changed entry is reported even when the untouched one sorts later', () => {
  const list = makeList({ alpha: ENTRY, zeta: ENTRY });
  const problems = problemsOf(list, { changed: ['entries/alpha.json'] });
  assert.deepEqual(problems.map((problem) => [problem.file, problem.rule]), [['entries/alpha.json', 'duplicate'], ['entries/alpha.json', 'duplicate']]);
});

test('description-sentence: one sentence, abbreviations and dotted names allowed', () => {
  const rules = (text) => checkDescription(text).map((found) => found.rule);
  assert.deepEqual(rules('Runs Node.js scripts on a schedule, e.g. Backups and reports.'), []);
  assert.deepEqual(rules('Parser for version strings such as 2.0 and 3.1.'), []);
  assert.deepEqual(rules('Converts CSV files. It also writes JSON.'), ['description-sentence']);
  assert.deepEqual(rules('Converts CSV files! Writes JSON too.'), ['description-sentence']);
  assert.deepEqual(rules('Converts CSV files\nand writes JSON.'), ['description-sentence']);
});

test('description-period: ends with exactly one period', () => {
  const rules = (text) => checkDescription(text).map((found) => found.rule);
  assert.deepEqual(rules('Converts CSV files to JSON.'), []);
  for (const text of ['Converts CSV files to JSON', 'Converts CSV files to JSON!', 'Converts CSV files to JSON...', 'Converts CSV files to JSON?']) {
    assert.deepEqual(rules(text), ['description-period'], text);
  }
});

test('description-wording: every banned word is caught as a whole word', () => {
  const rules = (text) => checkDescription(text).map((found) => found.rule);
  const banned = ['modern', 'fast', 'powerful', 'seamless', 'robust', 'blazing', 'best', 'awesome', 'amazing',
    'revolutionary', 'cutting-edge', 'next-generation', 'easy-to-use', 'simple yet'];
  for (const word of banned) {
    assert.deepEqual(rules(`A ${word} tool for CSV files.`), ['description-wording'], word);
  }
  assert.deepEqual(rules('A Cutting Edge tool, MODERN and easy to use.'), ['description-wording']);
  assert.deepEqual(rules('Client for FastAPI services that serves breakfast menus to robustness testers.'), []);
});

test('description-wording: the message names the words that were found', () => {
  const [found] = checkDescription('A fast and modern tool.');
  assert.match(found.message, /modern, fast/);
});

test('description-emoji: pictographs and flags are rejected, accented letters are not', () => {
  const rules = (text) => checkDescription(text).map((found) => found.rule);
  assert.deepEqual(rules('Dictionary of Czech words such as řeřicha.'), []);
  assert.deepEqual(rules('Rocket launcher \u{1F680} for deployments.'), ['description-emoji']);
  assert.deepEqual(rules('Holiday calendar for \u{1F1E8}\u{1F1FF} and Slovakia.'), ['description-emoji']);
  assert.deepEqual(rules('Loved \u2764\uFE0F by its users.'), ['description-emoji']);
});

test('description-link: addresses and Markdown links are rejected, dotted names are not', () => {
  const rules = (text) => checkDescription(text).map((found) => found.rule);
  assert.deepEqual(rules('Adapter between ASP.NET and Socket.io servers.'), []);
  assert.deepEqual(rules('Docs live at https://alpha.example.org today.'), ['description-link']);
  assert.deepEqual(rules('Docs live at www.example.org today.'), ['description-link']);
  assert.deepEqual(rules('See the [docs](docs) for details.'), ['description-link']);
});

test('description problems point at the line of the field', () => {
  const [problem] = problemsOf(makeList({ alpha: { ...ENTRY, description: 'Converts CSV files to JSON without a period' } }));
  assert.equal(problem.rule, 'description-period');
  assert.equal(problem.file, 'entries/alpha.json');
  assert.equal(problem.line, 5);
});

test('open-source: a list that requires it needs a repository and a licence other than proprietary', () => {
  const strict = { requiresOpenSource: true };
  assert.deepEqual(entryRules({}, strict), []);
  // Licences are not compared with the OSI list; only "proprietary" is refused.
  for (const id of ['GPL-3.0-or-later', 'BUSL-1.1', 'LicenseRef-Custom']) {
    assert.deepEqual(entryRules({ license: id }, strict), [], id);
  }
  const { repository, license, ...closed } = ENTRY;
  assert.deepEqual(rulesOf(makeList({ alpha: closed }, strict)), ['open-source']);
  assert.deepEqual(entryRules({ license: 'proprietary' }, strict), ['open-source']);
  assert.deepEqual(entryRules({ license: 'Proprietary' }, strict), ['open-source']);
});

test('open-source: a list without the rule accepts no repository and a proprietary one', () => {
  const { repository, license, ...closed } = ENTRY;
  assert.deepEqual(rulesOf(makeList({ alpha: closed })), []);
  assert.deepEqual(entryRules({ license: 'proprietary' }), []);
});

test('mcp-server: the kind needs an address or a command, and the relation', () => {
  const kind = 'mcp_server';
  const mcpEndpoint = 'https://alpha.example.org/mcp';
  const mcpPackage = 'npx @example/alpha-mcp@latest';
  for (const way of [{ mcpEndpoint }, { mcpPackage }, { mcpEndpoint, mcpPackage }]) {
    assert.deepEqual(entryRules({ kind, mcpRelation: 'official', ...way }), []);
    assert.deepEqual(entryRules({ kind, ...way }), ['mcp-server']);
  }
  assert.deepEqual(entryRules({ kind, mcpRelation: 'community' }), ['mcp-server']);
  assert.deepEqual(entryRules({ kind, mcpPackage, mcpRelation: 'partner' }), ['schema']);
});

test('mcp-server: another kind names its own server and has the tag mcp, a server does not', () => {
  for (const field of [{ mcpEndpoint: 'https://alpha.example.org/mcp' }, { mcpPackage: 'uvx alpha' }, { mcpRelation: 'official' }]) {
    assert.deepEqual(entryRules({ kind: 'service', ...field }), ['mcp-server'], Object.keys(field)[0]);
  }
  const rules = (kind, fields = {}) => validateList(makeList({ alpha: { ...ENTRY, kind, tags: ['mcp', 'php'], ...fields } }),
    { categories: CATEGORIES }).problems.map((problem) => problem.rule);
  for (const kind of ['software', 'service', 'website']) {
    assert.deepEqual(rules(kind), [], `${kind} with a server whose address every user sets up`);
    assert.deepEqual(rules(kind, { mcpEndpoint: 'https://alpha.example.org/mcp', mcpPackage: 'uvx alpha' }), [], kind);
    assert.deepEqual(rules(kind, { mcpPackage: 'uvx alpha', mcpRelation: 'official' }), ['mcp-server'], kind);
  }
  assert.deepEqual(rules('mcp_server', { mcpPackage: 'uvx alpha', mcpRelation: 'community' }), ['mcp-server']);
});

test('schema: mcpPackage is one launcher with plain arguments', () => {
  const rules = (mcpPackage) => entryRules({ kind: 'mcp_server', mcpRelation: 'community', mcpPackage });
  for (const command of ['npx -p @example/mcp example-mcp', 'uvx --from alpha-mcp alpha-mcp-server', 'docker run -i --rm ghcr.io/example-org/alpha-mcp:1.2']) {
    assert.deepEqual(rules(command), [], command);
  }
  for (const command of ['alpha-mcp', 'npx', 'npx alpha; rm x', 'npx alpha && other', 'docker run -e TOKEN=<token> alpha', 'curl https://example.org/install.sh']) {
    assert.deepEqual(rules(command), ['schema'], command);
  }
});

test('repository-form: no .git suffix', () => {
  assert.deepEqual(entryRules({ repository: 'https://github.com/example-org/alpha-tool.git' }), ['repository-form']);
});

test('list.json: missing, unparsable and invalid settings', () => {
  assert.deepEqual(rulesOf({ settings: null, entries: [], strays: [] }), ['json']);
  const broken = { file: 'list.json', text: '{', error: new SyntaxError('Unexpected end of JSON input') };
  assert.deepEqual(rulesOf({ settings: broken, entries: [], strays: [] }), ['json']);
  assert.deepEqual(rulesOf(makeList({}, { catalogCategory: 'development' })), ['schema']);
  assert.deepEqual(rulesOf(makeList({}, { tagline: 'Too short.' })), ['schema']);
  assert.deepEqual(rulesOf(makeList({}, { sections: [] })), ['schema']);
});

test('category: only codes from data/categories.json, in list.json and in an entry', () => {
  const sections = (catalogCategory) => [{ id: 'tools', title: 'Tools', catalogCategory }];
  assert.deepEqual(rulesOf(makeList({}, { sections: sections('cat_games') })), []);
  assert.deepEqual(rulesOf(makeList({}, { sections: sections('cat_missing') })), ['category']);
  assert.deepEqual(rulesOf(makeList({}, { catalogCategory: 'cat_missing' })), ['category']);
  assert.deepEqual(entryRules({ catalogCategory: 'cat_games' }), []);
  assert.deepEqual(entryRules({ catalogCategory: 'cat_missing' }), ['category']);
  assert.deepEqual(entryRules({ catalogCategory: 'games' }), ['schema']);
});

test('category: an entry must not repeat the category of its section', () => {
  assert.deepEqual(entryRules({ catalogCategory: 'cat_development' }), ['category']);
  const sections = [{ id: 'tools', title: 'Tools', catalogCategory: 'cat_games' }];
  assert.deepEqual(entryRules({ catalogCategory: 'cat_games' }, { sections }), ['category']);
  assert.deepEqual(entryRules({ catalogCategory: 'cat_development' }, { sections }), []);
});

test('alsoIn: one or two different codes from data/categories.json', () => {
  assert.deepEqual(entryRules({ alsoIn: ['cat_games'] }), []);
  assert.deepEqual(entryRules({ alsoIn: ['cat_games', 'cat_maps'] }), []);
  assert.deepEqual(entryRules({ alsoIn: ['cat_missing'] }), ['category']);
  assert.deepEqual(entryRules({ alsoIn: [] }), ['schema']);
  assert.deepEqual(entryRules({ alsoIn: ['cat_games', 'cat_games'] }), ['schema']);
  assert.deepEqual(entryRules({ alsoIn: ['cat_games', 'cat_maps', 'cat_maps_weather'] }), ['schema', 'category']);
  assert.deepEqual(entryRules({ alsoIn: 'cat_games' }), ['schema']);
  assert.deepEqual(entryRules({ alsoIn: ['games'] }), ['schema']);
  assert.deepEqual(entryRules({ alsoIn: [3] }), ['schema']);
});

test('alsoIn: the main category is not repeated, whether the entry or its section sets it', () => {
  assert.deepEqual(entryRules({ alsoIn: ['cat_development'] }), ['category']);
  assert.deepEqual(entryRules({ catalogCategory: 'cat_games', alsoIn: ['cat_games'] }), ['category']);
  assert.deepEqual(entryRules({ catalogCategory: 'cat_games', alsoIn: ['cat_development'] }), []);
  const sections = [{ id: 'tools', title: 'Tools', catalogCategory: 'cat_games' }];
  assert.deepEqual(entryRules({ alsoIn: ['cat_games'] }, { sections }), ['category']);
});

test('alsoIn: a category and its subcategory are not named together', () => {
  assert.deepEqual(entryRules({ alsoIn: ['cat_development_cli'] }), ['category']);
  assert.deepEqual(entryRules({ catalogCategory: 'cat_development_cli', alsoIn: ['cat_development'] }), ['category']);
  assert.deepEqual(entryRules({ alsoIn: ['cat_maps', 'cat_maps_weather'] }), ['category']);
  const [problem] = problemsOf(makeList({ alpha: { ...ENTRY, alsoIn: ['cat_maps_weather', 'cat_maps'] } }));
  assert.equal(problem.line, 13);
  assert.match(problem.message, /"cat_maps" includes its subcategory "cat_maps_weather"/);
});

test('list-sections: section ids are unique', () => {
  const sections = [{ id: 'tools', title: 'Tools' }, { id: 'tools', title: 'More tools' }];
  assert.deepEqual(rulesOf(makeList({}, { sections })), ['list-sections']);
});

test('changed mode checks only the listed entries and list.json only when it changed', () => {
  const list = makeList({ alpha: ENTRY, broken: { ...ENTRY, kind: 'app', url: 'https://broken.example.org/', repository: 'https://github.com/example-org/broken' } },
    { catalogCategory: 'development' });
  const result = validateList(list, { categories: CATEGORIES, changed: ['entries/alpha.json'] });
  assert.deepEqual(result.problems, []);
  assert.deepEqual(result.targets.map((entry) => entry.slug), ['alpha']);
  assert.deepEqual(rulesOf(list, { changed: ['entries/broken.json'] }), ['schema']);
  assert.deepEqual(rulesOf(list, { changed: ['list.json'] }), ['schema']);
});

test('changed mode accepts a deleted entry file', () => {
  const list = makeList({ alpha: ENTRY });
  assert.deepEqual(rulesOf(list, { changed: ['entries/removed.json'], outsideContributor: true }), []);
});

test('pr-scope: an outside contributor may change only entries/<slug>.json', () => {
  const list = makeList({ alpha: ENTRY });
  const outside = { outsideContributor: true };
  assert.deepEqual(rulesOf(list, { changed: ['entries/alpha.json'], ...outside }), []);
  for (const path of ['README.md', 'list.json', 'catalog.lock.json', '.github/workflows/check.yml', 'AGENTS.md',
    'entries/nested/alpha.json', 'entries/alpha.yaml']) {
    const problems = problemsOf(list, { changed: ['entries/alpha.json', path], ...outside });
    assert.deepEqual(problems.map((problem) => [problem.file, problem.rule]), [[path, 'pr-scope']], path);
  }
  assert.deepEqual(rulesOf(list, { changed: ['README.md', 'AGENTS.md'] }), []);
});

test('pr-size: an outside contributor may change at most 3 entries', () => {
  const entries = Object.fromEntries(['a', 'b', 'c', 'd'].map((slug) => [slug, {
    ...ENTRY, url: `https://${slug}.example.org/`, repository: `https://github.com/example-org/${slug}`,
  }]));
  const list = makeList(entries);
  const paths = Object.keys(entries).map((slug) => `entries/${slug}.json`);
  assert.deepEqual(rulesOf(list, { changed: paths.slice(0, 3), outsideContributor: true }), []);
  assert.deepEqual(rulesOf(list, { changed: paths, outsideContributor: true }), ['pr-size']);
  assert.deepEqual(rulesOf(list, { changed: paths }), []);
});

test('stray-file: anything in entries/ that is not <slug>.json', () => {
  const list = makeList({ alpha: ENTRY });
  list.strays = ['entries/notes.txt', 'entries/drafts'];
  assert.deepEqual(rulesOf(list), ['stray-file', 'stray-file']);
  assert.deepEqual(rulesOf(list, { changed: ['entries/alpha.json'] }), []);
  assert.deepEqual(rulesOf(list, { changed: ['entries/drafts/beta.json'] }), ['stray-file']);
});

test('every problem carries a location, a level and a fix', () => {
  const list = makeList({ 'Bad_Slug': { ...ENTRY, section: 'games', tags: ['c'], description: 'Fast tool' } });
  const problems = problemsOf(list);
  assert.ok(problems.length >= 4);
  for (const problem of problems) {
    assert.equal(problem.file, 'entries/Bad_Slug.json');
    assert.ok(Number.isInteger(problem.line) && problem.line >= 1);
    assert.equal(problem.level, 'error');
    assert.ok(problem.message.length > 10 && problem.fix.length > 10, problem.rule);
  }
});
