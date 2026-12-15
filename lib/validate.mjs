import { checkLongDescription } from './descriptions.mjs';
import { checkIcon } from './icons.mjs';
import { checkImage } from './images.mjs';
import { DESCRIPTION_PATH, ENTRY_PATH, ICON_PATH, IMAGE_PATH, readSchema } from './list.mjs';
import { validateSchema } from './schema.mjs';

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SLUG_MAX = 60;
export const OUTSIDE_ENTRY_LIMIT = 3;
// Wider than IMAGE_PATH, so that a wrong file name is reported as such and not as out of scope.
const IMAGE_FOLDER_PATH = /^images\/([^/]+)\/[^/]+$/;

const BANNED_WORDS = [
  'modern', 'fast', 'powerful', 'seamless', 'robust', 'blazing', 'best', 'awesome', 'amazing',
  'revolutionary', 'cutting-edge', 'next-generation', 'easy-to-use', 'simple yet',
].map((phrase) => ({
  phrase,
  // "cutting edge" and "cutting-edge" are the same claim; "fast" must not match "FastAPI".
  pattern: new RegExp(`(?<![\\p{L}\\p{N}])${phrase.replace(/[- ]/g, '[-\\s]')}(?![\\p{L}\\p{N}])`, 'iu'),
}));

const ABBREVIATIONS = /\b(e\.g|i\.e|vs|etc|incl|approx)\./gi;
const SENTENCE_BREAK = /[.!?]["')\]]?\s+["'(\[]?[\p{Lu}\p{N}]/u;
const CONTROL_CHARACTER = /[\u0000-\u001F\u007F]/;
// U+1F1E6-1F1FF are flag letters; U+FE0F and U+200D only occur in emoji sequences.
const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{200D}]/u;
const LINK = /:\/\/|\bwww\.|\]\(/i;
// Line breaks, other control characters and invisible ones such as U+200B; the catalog refuses them all.
const INVISIBLE = /[\p{Cc}\p{Cf}]/u;
const FORGES = new Set(['github.com', 'gitlab.com', 'codeberg.org']);

const quote = (value) => JSON.stringify(value);

function lineOf(text, property) {
  if (!property) return 1;
  const key = JSON.stringify(property).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`^[ \\t]*${key}[ \\t]*:`, 'm').exec(text);
  return match ? text.slice(0, match.index).split('\n').length : 1;
}

function syntaxErrorLine(error, text) {
  const line = /\(line (\d+) column \d+\)/.exec(error.message);
  if (line) return Number(line[1]);
  const lineAt = (offset) => text.slice(0, offset).split('\n').length;
  if (/end of JSON input/.test(error.message)) return lineAt(text.length);
  // For an unexpected token V8 gives no position, only up to 10 characters of text on each side.
  const quoted = /, (\.\.\.)?"([\s\S]*?)"(\.\.\.)? is not valid JSON$/.exec(error.message);
  const start = quoted ? text.indexOf(quoted[2]) : -1;
  return start === -1 ? 1 : lineAt(start + (quoted[1] ? 10 : 0));
}

/** Builds a problem located at a top-level property of a loaded document. */
export function problemAt(document, property, rule, message, fix, level = 'error') {
  return { file: document.file, line: lineOf(document.text, property), rule, level, message, fix };
}

function jsonProblem(document) {
  if (document.text.startsWith('\uFEFF')) {
    return { file: document.file, line: 1, rule: 'json', level: 'error',
      message: 'The file starts with a byte order mark, which JSON does not allow.',
      fix: 'Save the file as UTF-8 without BOM.' };
  }
  return { file: document.file, line: syntaxErrorLine(document.error, document.text), rule: 'json', level: 'error',
    message: `The file is not valid JSON: ${document.error.message}.`,
    fix: 'Check commas, quotes and brackets near the reported line.' };
}

function schemaProblems(schema, document) {
  return validateSchema(schema, document.data).map((found) =>
    problemAt(document, found.property, 'schema', found.message, found.fix));
}

/**
 * Key under which two addresses count as the same project: host without case,
 * path without trailing slashes, and on the known forges without case and ".git".
 */
export function urlKey(value) {
  if (typeof value !== 'string' || !URL.canParse(value)) return null;
  const url = new URL(value);
  let path = url.pathname.replace(/\/+$/, '');
  if (FORGES.has(url.host)) path = path.toLowerCase().replace(/\.git$/, '');
  return `${url.host}${path}${url.search}`;
}

function categoryProblem(document, property, code, categories) {
  // A value of another type or form is already reported by the schema.
  if (typeof code !== 'string' || !/^cat_[a-z0-9_]+$/.test(code) || Object.hasOwn(categories, code)) return [];
  return [problemAt(document, property, 'category',
    `The catalog category ${quote(code)} is not in list-kit data/categories.json.`,
    `Use one of: ${Object.keys(categories).join(', ')}.`)];
}

/** Whether `code` is a subcategory of `parent`; its code then starts with the code of the parent. */
const isSubcategory = (code, parent) => code.startsWith(`${parent}_`);

/** Checks "alsoIn" against the category the entry is published in, which is `main`. */
function alsoInProblems(entry, main, categories) {
  const listed = entry.data.alsoIn;
  if (!Array.isArray(listed)) return [];
  const problems = listed.flatMap((code) => categoryProblem(entry, 'alsoIn', code, categories));
  const add = (message, fix) => problems.push(problemAt(entry, 'alsoIn', 'category', message, fix));
  if (listed.includes(main)) {
    add(`"alsoIn" repeats the main category ${quote(main)}.`, 'Remove it; the entry is in its main category already.');
  }
  const all = [...new Set([main, ...listed])].filter((code) => typeof code === 'string' && Object.hasOwn(categories, code));
  for (const parent of all) {
    for (const code of all.filter((other) => isSubcategory(other, parent))) {
      add(`${quote(parent)} includes its subcategory ${quote(code)}, and the entry names both.`,
        'Keep the subcategory; the catalog shows its projects in the parent category as well.');
    }
  }
  return problems;
}

function checkSettings(document, categories) {
  const problems = schemaProblems(readSchema('list'), document);
  problems.push(...categoryProblem(document, 'catalogCategory', document.data.catalogCategory, categories));
  const seen = new Set();
  for (const section of Array.isArray(document.data.sections) ? document.data.sections : []) {
    problems.push(...categoryProblem(document, 'sections', section?.catalogCategory, categories));
    if (seen.has(section?.id)) {
      problems.push(problemAt(document, 'sections', 'list-sections',
        `The section id ${quote(section.id)} is used more than once.`, 'Give every section its own id.'));
    }
    seen.add(section?.id);
  }
  return problems;
}

export function checkDescription(text) {
  const found = [];
  const add = (rule, message, fix) => found.push({ rule, message, fix });

  if (CONTROL_CHARACTER.test(text)) {
    add('description-sentence', 'The description contains a line break or a control character.',
      'Write it as one line of plain text.');
  } else if (SENTENCE_BREAK.test(text.replace(ABBREVIATIONS, '$1'))) {
    add('description-sentence', 'The description has more than one sentence.',
      'Keep one sentence that says what the project does.');
  }
  if (!/[^.!?]\.$/u.test(text)) {
    add('description-period', 'The description does not end with a single period.',
      'End the sentence with ".", not with "!", "?" or "...".');
  }
  const banned = BANNED_WORDS.filter(({ pattern }) => pattern.test(text)).map(({ phrase }) => phrase);
  if (banned.length > 0) {
    add('description-wording', `The description uses promotional wording: ${banned.join(', ')}.`,
      'Say what the project does instead, for example which task, input or protocol it handles.');
  }
  if (EMOJI.test(text)) {
    add('description-emoji', 'The description contains an emoji or a pictograph.', 'Remove it; use plain text.');
  }
  if (LINK.test(text)) {
    add('description-link', 'The description contains a link.',
      'Remove it; addresses belong in "url" and "repository".');
  }
  return found;
}

function checkEntry(entry, { schema, settings, sections, categories }) {
  const problems = [];
  const add = (property, rule, message, fix) => problems.push(problemAt(entry, property, rule, message, fix));

  if (!SLUG.test(entry.slug) || entry.slug.length > SLUG_MAX) {
    add(null, 'slug', `The file name ${quote(entry.slug)} is not a valid slug.`,
      `Rename the file: lowercase letters, digits and single hyphens, at most ${SLUG_MAX} characters, for example "my-project.json".`);
  }
  if (entry.error) {
    problems.push(jsonProblem(entry));
    return problems;
  }

  problems.push(...schemaProblems(schema, entry));
  const data = entry.data;
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return problems;

  if (typeof data.section === 'string' && !sections.has(data.section)) {
    add('section', 'section', `"section" is ${quote(data.section)}, but list.json has no section with that id.`,
      `Use one of: ${[...sections.keys()].join(', ')}.`);
  }
  problems.push(...categoryProblem(entry, 'catalogCategory', data.catalogCategory, categories));
  if (data.catalogCategory !== undefined && data.catalogCategory === sections.get(data.section)) {
    add('catalogCategory', 'category', `"catalogCategory" repeats the category of the section ${quote(data.section)}.`,
      'Remove "catalogCategory"; the entry gets the category of its section.');
  }
  problems.push(...alsoInProblems(entry, data.catalogCategory ?? sections.get(data.section), categories));
  for (const tag of Array.isArray(data.tags) ? data.tags : []) {
    // The catalog refuses one-character codes, and with them the whole list.
    if (typeof tag === 'string' && tag.length < 2) {
      add('tags', 'tag', `The tag ${quote(tag)} has one character; the catalog needs at least two.`,
        'Use a longer code, or pick an existing one from list-kit data/tags.json.');
    }
  }
  if (typeof data.description === 'string') {
    for (const found of checkDescription(data.description)) {
      add('description', found.rule, found.message, found.fix);
    }
  }
  if (data.kind === 'mcp_server') {
    if (data.mcpEndpoint === undefined && data.mcpPackage === undefined) {
      add('kind', 'mcp-server', 'The entry does not say how to connect to the MCP server.',
        'Add "mcpEndpoint" with the address of the hosted server, "mcpPackage" with the command that starts it locally, or both.');
    }
    if (data.mcpRelation === undefined) {
      add('kind', 'mcp-server', 'The entry does not say who publishes the MCP server.',
        'Set "mcpRelation" to "official" when it is the maker of the product the server gives access to, otherwise to "community".');
    }
    if (Array.isArray(data.tags) && data.tags.includes('mcp')) {
      add('tags', 'mcp-server', 'The tag "mcp" repeats "kind".',
        'Remove the tag; it marks projects of another kind that have an MCP server of their own.');
    }
  } else {
    if (data.mcpRelation !== undefined) {
      add('mcpRelation', 'mcp-server', `"mcpRelation" is set, but "kind" is ${quote(data.kind)}.`,
        'Remove it; only a server published by the maker of the project belongs here. Somebody else\'s server is an entry of its own with the kind "mcp_server".');
    }
    const hasServer = data.mcpEndpoint !== undefined || data.mcpPackage !== undefined;
    if (hasServer && Array.isArray(data.tags) && !data.tags.includes('mcp')) {
      add('tags', 'mcp-server', 'The entry has an MCP server, but not the tag "mcp".', 'Add the tag "mcp".');
    }
  }
  if (typeof data.repository === 'string' && /\.git$/i.test(data.repository)) {
    add('repository', 'repository-form', '"repository" ends with ".git".',
      'Use the address of the repository page, without ".git".');
  }
  if (settings.requiresOpenSource === true) {
    if (data.repository === undefined) {
      add(null, 'open-source', 'This list accepts only open-source projects, and the entry has no "repository".',
        'Add the public source repository and its SPDX licence. A project without one belongs in a list without this rule.');
    } else if (typeof data.license === 'string' && data.license.toLowerCase() === 'proprietary') {
      add('license', 'open-source', 'This list accepts only open-source projects, and "license" is "proprietary".',
        'Use the SPDX identifier of the licence the repository declares, or withdraw the entry.');
    }
  }
  return problems;
}

function duplicateProblems(list, targets) {
  const owners = new Map();
  for (const entry of list.entries) {
    if (!entry.data || typeof entry.data !== 'object') continue;
    for (const key of new Set([urlKey(entry.data.url), urlKey(entry.data.repository)])) {
      if (key === null) continue;
      owners.set(key, [...(owners.get(key) ?? []), entry]);
    }
  }

  const problems = [];
  const targetSet = new Set(targets);
  for (const entry of targets) {
    if (!entry.data || typeof entry.data !== 'object') continue;
    for (const property of ['url', 'repository']) {
      const key = urlKey(entry.data[property]);
      // Two checked entries that collide are reported once, on the later slug.
      const earlier = (owners.get(key) ?? []).filter((other) =>
        other !== entry && (!targetSet.has(other) || other.slug < entry.slug));
      if (key === null || earlier.length === 0) continue;
      if (property === 'repository' && key === urlKey(entry.data.url)) continue;
      problems.push(problemAt(entry, property, 'duplicate',
        `${quote(property)} is already listed by ${earlier.map((other) => other.file).join(', ')}.`,
        'Edit the existing entry instead of adding a second one.'));
    }
  }
  return problems;
}

function iconProblems(list, icons) {
  const problems = [];
  const slugs = new Set(list.entries.map((entry) => entry.slug));
  for (const icon of icons) {
    const add = ({ rule, message, fix }) => problems.push({ file: icon.file, line: 1, rule, level: 'error', message, fix });
    if (!slugs.has(icon.slug)) {
      add({ rule: 'icon-entry', message: `The icon has no entry: entries/${icon.slug}.json does not exist.`,
        fix: 'Give the icon the same name as the file of its entry, including letter case, or delete it.' });
    }
    checkIcon(icon).forEach(add);
  }
  return problems;
}

function longDescriptionProblems(list, descriptions) {
  const problems = [];
  const slugs = new Set(list.entries.map((entry) => entry.slug));
  for (const description of descriptions) {
    const { slug, file } = description;
    const add = ({ rule, line = 1, message, fix }) => problems.push({ file, line, rule, level: 'error', message, fix });
    if (!slugs.has(slug)) {
      add({ rule: 'text-entry', message: `The description has no entry: entries/${slug}.json does not exist.`,
        fix: 'Give the file the same name as its entry, including letter case, or delete it.' });
    }
    checkLongDescription(description).forEach(add);
  }
  return problems;
}

/** Compares the files in images/<slug>/ with "images" of the entry and checks every file. */
function imageProblems(list, images, entries) {
  const problems = [];
  const listed = new Map(list.entries.map((entry) =>
    [entry.slug, Array.isArray(entry.data?.images) ? entry.data.images.map((image) => image?.file) : []]));
  const broken = new Set(list.entries.filter((entry) => entry.error).map((entry) => entry.slug));

  const seen = new Map();
  for (const image of images) {
    const { slug, file, name } = image;
    const add = ({ rule, message, fix }) => problems.push({ file, line: 1, rule, level: 'error', message, fix });
    if (!listed.has(slug)) {
      add({ rule: 'image-entry', message: `The image has no entry: entries/${slug}.json does not exist.`,
        fix: 'Give the folder the same name as the file of its entry, without ".json", or delete it.' });
    } else if (!broken.has(slug) && !listed.get(slug).includes(name)) {
      add({ rule: 'image-file', message: `The image is not listed in entries/${slug}.json.`,
        fix: `Add { "file": "${name}", "alt": "..." } to "images" with a text that says what it shows, or delete the file.` });
    }
    const content = image.read();
    const key = `${slug} ${content.sha256}`;
    if (content.sha256 !== null && seen.has(key)) {
      add({ rule: 'image-file', message: `The image has the same content as ${seen.get(key)}.`,
        fix: 'Keep one of the two files and remove the other one from "images".' });
    }
    seen.set(key, file);
    checkImage({ name, ...content }).forEach(add);
  }

  const onDisk = new Set(list.images.map((image) => image.file));
  for (const entry of entries) {
    const names = listed.get(entry.slug);
    const add = (rule, message, fix) => problems.push(problemAt(entry, 'images', rule, message, fix));
    for (const name of new Set(names)) {
      const path = `images/${entry.slug}/${name}`;
      // The schema reports a name of another form.
      if (!IMAGE_PATH.test(path)) continue;
      if (!onDisk.has(path)) {
        add('image-file', `"images" lists ${quote(name)}, but ${path} does not exist.`, 'Add the file, or remove it from "images".');
      }
      if (names.indexOf(name) !== names.lastIndexOf(name)) {
        add('image-file', `"images" lists ${quote(name)} more than once.`, 'Keep one of them.');
      }
    }
    if (names.length === 0) continue;
    for (const image of entry.data.images) {
      const texts = typeof image?.alt === 'string' ? [['alt', image.alt]]
        : Object.entries(image?.alt ?? {}).map(([language, text]) => [`alt.${language}`, text]);
      // The schema reports a text of another type.
      for (const [name, text] of texts.filter(([, value]) => typeof value === 'string')) {
        if (text !== text.trim() || INVISIBLE.test(text) || EMOJI.test(text) || LINK.test(text)) {
          add('image-alt', `"${name}" of ${quote(image.file)} is not one line of plain text.`,
            'Remove line breaks, invisible characters, links, emoji and the spaces around the text.');
        }
      }
    }
  }
  return problems;
}

function strayProblem(file) {
  const problem = (message, fix) => ({ file, line: 1, rule: 'stray-file', level: 'error', message, fix });
  if (/^icons(\/|$)/.test(file)) {
    return problem(`${file} is not an icon file.`,
      'icons/ holds only regular <slug>.png files, one per entry, without subfolders or symbolic links. Move or delete this one.');
  }
  if (/^descriptions(\/|$)/.test(file)) {
    return problem(`${file} is not a description of an entry.`,
      'descriptions/ holds only regular <slug>.md files, one per entry, without subfolders or symbolic links. Move or delete this one.');
  }
  if (/^images(\/|$)/.test(file)) {
    return problem(`${file} is not an image of an entry.`,
      'images/<slug>/ holds only regular .png, .jpg and .webp files with names of at most 40 lowercase letters, digits and hyphens, without subfolders or symbolic links. Rename, move or delete this one.');
  }
  return problem(`${file} is not an entry file.`,
    'entries/ holds only regular <slug>.json files, one per project, without subfolders or symbolic links. Move or delete this one.');
}

/**
 * Runs every check that needs no network.
 * `changed` (paths relative to the list root) limits the checks to a pull request's files;
 * duplicates are still looked up in the whole list. Returns { problems, targets, descriptions,
 * icons, images }, where targets are the checked entries and the others the checked files.
 */
export function validateList(list, { categories, changed = null, outsideContributor = false }) {
  const missing = (message, fix) => ({
    problems: [{ file: 'list.json', line: 1, rule: 'json', level: 'error', message, fix }],
    targets: [],
    descriptions: [],
    icons: [],
    images: [],
  });
  if (!list.settings) {
    return missing('list.json does not exist.', 'Create the list with list-kit bin/new-list.mjs.');
  }
  if (list.settings.error) return { problems: [jsonProblem(list.settings)], targets: [], descriptions: [], icons: [], images: [] };

  const settings = list.settings.data;
  const problems = [];
  let targets = list.entries;
  let descriptions = list.descriptions;
  let icons = list.icons;
  let images = list.images;
  let touched = list.entries;
  let strays = list.strays;

  if (changed) {
    const paths = new Set(changed);
    const refused = new Set();
    // All files of an entry count once, so the first path seen for a slug stands for all.
    const bySlug = new Map();
    for (const path of paths) {
      const slug = [ENTRY_PATH, DESCRIPTION_PATH, ICON_PATH, IMAGE_FOLDER_PATH].map((pattern) => pattern.exec(path)).find(Boolean)?.[1];
      if (slug === undefined) refused.add(path);
      else if (!bySlug.has(slug)) bySlug.set(slug, path);
    }
    if (outsideContributor) {
      for (const path of refused) {
        problems.push({ file: path, line: 1, rule: 'pr-scope', level: 'error',
          message: `${path} can be changed only by members of the organization.`,
          fix: 'Revert this file. A pull request from outside the organization may add or edit only entries/<slug>.json, descriptions/<slug>.md, icons/<slug>.png and files in images/<slug>/.' });
      }
      if (bySlug.size > OUTSIDE_ENTRY_LIMIT) {
        problems.push({ file: [...bySlug.values()][OUTSIDE_ENTRY_LIMIT], line: 1, rule: 'pr-size', level: 'error',
          message: `This pull request changes ${bySlug.size} entries; the limit is ${OUTSIDE_ENTRY_LIMIT}. All files of an entry count as one.`,
          fix: `Split it into pull requests with at most ${OUTSIDE_ENTRY_LIMIT} entries each.` });
      }
    }
    targets = list.entries.filter((entry) => paths.has(entry.file));
    // Deleting or renaming an entry leaves its other files behind, and deleting an image leaves its
    // record in the entry, so all of them are checked when one changes.
    const isTouched = ({ slug }) => bySlug.has(slug);
    descriptions = list.descriptions.filter(isTouched);
    icons = list.icons.filter(isTouched);
    images = list.images.filter(isTouched);
    touched = list.entries.filter(isTouched);
    strays = [...paths].filter((path) => !(outsideContributor && refused.has(path)) &&
      list.strays.some((stray) => path === stray || path.startsWith(`${stray}/`)));
  }

  if (!changed || changed.includes('list.json')) problems.push(...checkSettings(list.settings, categories));
  problems.push(...strays.map(strayProblem));

  const context = {
    schema: readSchema('entry'),
    settings,
    // Section id -> catalog category of its entries.
    sections: new Map((Array.isArray(settings.sections) ? settings.sections : []).map((section) =>
      [section?.id, section?.catalogCategory ?? settings.catalogCategory])),
    categories,
  };
  for (const entry of targets) problems.push(...checkEntry(entry, context));
  problems.push(...duplicateProblems(list, targets), ...longDescriptionProblems(list, descriptions), ...iconProblems(list, icons),
    ...imageProblems(list, images, touched));

  return { problems, targets, descriptions, icons, images };
}
