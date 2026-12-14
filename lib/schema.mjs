const ANNOTATIONS = new Set(['$schema', '$id', 'title', 'description']);
const KEYWORDS = new Set([
  'type', 'enum', 'required', 'properties', 'additionalProperties', 'dependentRequired',
  'minLength', 'maxLength', 'pattern', 'format', 'minItems', 'maxItems', 'uniqueItems', 'items', 'oneOf',
]);

const quote = (value) => JSON.stringify(value);

function typeOf(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (Number.isInteger(value)) return 'integer';
  return typeof value;
}

/**
 * Checks a value against the JSON Schema subset used by schema/*.json.
 * A keyword outside that subset throws, so a schema edit cannot be silently ignored.
 * Returns problems as { path, property, keyword, message, fix }; property is the top-level key.
 */
export function validateSchema(schema, value, path = '') {
  for (const keyword of Object.keys(schema)) {
    if (!KEYWORDS.has(keyword) && !ANNOTATIONS.has(keyword)) {
      throw new Error(`Schema keyword "${keyword}" is not supported by lib/schema.mjs`);
    }
  }

  const label = path === '' ? 'The file' : quote(path);
  const problems = [];
  const add = (keyword, message, fix, at = path) => {
    problems.push({ path: at, property: at.split(/[.[]/)[0], keyword, message, fix });
  };

  if (schema.oneOf !== undefined) {
    // Alternatives differ in their type, which picks the one to check the value against.
    const alternative = schema.oneOf.find(({ type }) => type === typeOf(value));
    if (alternative) return validateSchema(alternative, value, path);
    const types = schema.oneOf.map(({ type }) => type).join(' or ');
    add('type', `${label} must be of type ${types}, but it is of type ${typeOf(value)}.`, `Change the value to type ${types}.`);
    return problems;
  }

  if (schema.type !== undefined) {
    const actual = typeOf(value);
    const matches = actual === schema.type || (schema.type === 'number' && actual === 'integer');
    if (!matches) {
      add('type', `${label} must be of type ${schema.type}, but it is of type ${actual}.`,
        `Change the value to type ${schema.type}.`);
      return problems;
    }
  }

  if (schema.enum !== undefined && !schema.enum.includes(value)) {
    add('enum', `${label} is ${quote(value)}, which is not an allowed value.`,
      `Use one of: ${schema.enum.join(', ')}.`);
  }

  if (typeof value === 'string') {
    const length = [...value].length;
    if (schema.minLength !== undefined && length < schema.minLength) {
      add('minLength', `${label} has ${length} characters; the minimum is ${schema.minLength}.`,
        `Write at least ${schema.minLength} characters.`);
    }
    if (schema.maxLength !== undefined && length > schema.maxLength) {
      add('maxLength', `${label} has ${length} characters; the maximum is ${schema.maxLength}.`,
        `Shorten it to ${schema.maxLength} characters or fewer.`);
    }
    if (schema.format === 'uri' && !URL.canParse(value)) {
      add('format', `${label} is not a valid URL.`, 'Write a full address such as https://example.org/.');
    } else if (schema.pattern !== undefined && !new RegExp(schema.pattern, 'u').test(value)) {
      add('pattern', `${label} does not have the expected form.`,
        `It must match ${schema.pattern}${schema.description ? ` (${schema.description})` : ''}`);
    }
  }

  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      add('minItems', `${label} has ${value.length} items; the minimum is ${schema.minItems}.`,
        `List at least ${schema.minItems}.`);
    }
    if (schema.maxItems !== undefined && value.length > schema.maxItems) {
      add('maxItems', `${label} has ${value.length} items; the maximum is ${schema.maxItems}.`,
        `Keep the ${schema.maxItems} most relevant ones.`);
    }
    if (schema.uniqueItems) {
      const seen = new Set();
      for (const item of value) {
        const key = JSON.stringify(item);
        if (seen.has(key)) add('uniqueItems', `${label} lists ${key} more than once.`, 'Remove the repeated item.');
        seen.add(key);
      }
    }
    if (schema.items !== undefined) {
      value.forEach((item, index) => {
        problems.push(...validateSchema(schema.items, item, `${path}[${index}]`));
      });
    }
  }

  if (typeOf(value) === 'object') {
    const known = schema.properties ?? {};
    const inside = path === '' ? '' : ` in ${quote(path)}`;
    for (const key of schema.required ?? []) {
      if (!Object.hasOwn(value, key)) {
        add('required', `The required field ${quote(key)} is missing${inside}.`, `Add ${quote(key)}.`);
      }
    }
    for (const [key, child] of Object.entries(value)) {
      const childPath = path === '' ? key : `${path}.${key}`;
      if (Object.hasOwn(known, key)) {
        problems.push(...validateSchema(known[key], child, childPath));
      } else if (schema.additionalProperties === false) {
        add('additionalProperties', `The field ${quote(key)} is not allowed${inside}.`,
          `Remove it or fix the spelling. Allowed fields: ${Object.keys(known).filter((name) => name !== '$schema').join(', ')}.`,
          childPath);
      }
    }
    for (const [key, needed] of Object.entries(schema.dependentRequired ?? {})) {
      if (!Object.hasOwn(value, key)) continue;
      for (const other of needed) {
        if (!Object.hasOwn(value, other)) {
          add('dependentRequired', `${quote(other)} is required when ${quote(key)} is set.`, `Add ${quote(other)}.`,
            path === '' ? key : `${path}.${key}`);
        }
      }
    }
  }

  return problems;
}
