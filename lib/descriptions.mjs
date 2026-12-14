export const DESCRIPTION_MIN = 200;
export const DESCRIPTION_MAX = 6000;
// Four bytes is the longest character in UTF-8, so a file over this limit is too long in any case.
export const DESCRIPTION_MAX_BYTES = 4 * DESCRIPTION_MAX;

const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** The text as the catalog stores it, so a checkout with CRLF gives the same fingerprint. */
export function normalizeDescription(text) {
  return text.replace(/\r\n?/g, '\n').trim();
}

/** Lines outside fenced code blocks, with inline code blanked out, as { line, text }. */
function proseLines(text) {
  const lines = [];
  let fence = null;
  text.split(/\r\n?|\n/).forEach((line, index) => {
    const mark = FENCE.exec(line)?.[1];
    if (fence !== null) {
      if (mark?.startsWith(fence) && line.trim() === mark) fence = null;
    } else if (mark) {
      fence = mark;
    } else {
      lines.push({ line: index + 1, text: line.replace(/(`+)(?!`).*?(?<!`)\1(?!`)/g, (code) => ' '.repeat(code.length)) });
    }
  });
  return lines;
}

/**
 * Returns what is wrong with the long description of an entry, as { rule, line, message, fix }.
 * `bytes` holds the whole file, or its start when `size` is over DESCRIPTION_MAX_BYTES.
 */
export function checkLongDescription({ size, bytes }) {
  const found = [];
  const add = (rule, line, message, fix) => found.push({ rule, line, message, fix });

  if (size > DESCRIPTION_MAX_BYTES) {
    add('text-length', 1, `The description has ${size} bytes; the limit is ${DESCRIPTION_MAX} characters.`,
      'Keep what helps a reader decide, and leave the rest to the documentation of the project.');
    return found;
  }
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    add('text-encoding', 1, 'The file is not valid UTF-8.', 'Save it as UTF-8 without BOM.');
    return found;
  }
  if (text.startsWith('\uFEFF')) {
    add('text-encoding', 1, 'The file starts with a byte order mark.', 'Save the file as UTF-8 without BOM.');
    text = text.slice(1);
  }
  const length = [...normalizeDescription(text)].length;
  if (length < DESCRIPTION_MIN || length > DESCRIPTION_MAX) {
    add('text-length', 1, `The description has ${length} characters; it must have ${DESCRIPTION_MIN} to ${DESCRIPTION_MAX}.`,
      length < DESCRIPTION_MIN
        ? 'Say what the project is for, what it does, what it needs and where to start, or delete the file.'
        : 'Keep what helps a reader decide, and leave the rest to the documentation of the project.');
  }

  text.split(/\r\n?|\n/).forEach((line, index) => {
    if (/(?!\t)[\p{Cc}\p{Cf}]/u.test(line)) {
      add('text-characters', index + 1, 'The line contains an invisible or control character.', 'Delete it and type the surrounding text again.');
    }
    // The catalog refuses this in code as well, because it does not parse the text before storing it.
    if (/<[\p{L}/!?]/u.test(line)) {
      add('text-html', index + 1, 'The line contains HTML or a word in angle brackets.',
        'Use Markdown, write a link as [text](https://...) and a placeholder in capital letters.');
    }
  });

  for (const { line, text: prose } of proseLines(text)) {
    const heading = /^ {0,3}(#{1,6})(?:\s|$)/.exec(prose);
    if ((heading && (heading[1].length === 1 || heading[1].length > 3)) || /^ {0,3}=+\s*$/.test(prose)) {
      add('text-heading', line, 'The heading has a level the page does not use.',
        'Start headings with "## ", and the ones under them with "### ". The page already has its title.');
    }
    if (/!\[/.test(prose)) {
      add('text-image', line, 'The line contains an image.', 'Put it in images/<slug>/ and list it in "images" of the entry.');
    }
    if (/^\s*\|?\s*:?-+:?\s*\|/.test(prose)) {
      add('text-table', line, 'The catalog does not show tables.', 'Write the rows as a list.');
    }
    const targets = [...prose.matchAll(/\]\(\s*([^)\s]*)/g), ...prose.matchAll(/^ {0,3}\[[^\]]+\]:\s*(\S*)/g)].map((match) => match[1]);
    for (const target of targets.filter((address) => !/^https:\/\/[^/]/i.test(address))) {
      add('text-link', line, `The link leads to ${JSON.stringify(target)}, not to an https:// address.`,
        'Use the full https:// address, or remove the link.');
    }
  }
  return found;
}
