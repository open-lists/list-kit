import assert from 'node:assert/strict';
import test from 'node:test';
import { validateSchema } from '../lib/schema.mjs';

const keywords = (schema, value) => validateSchema(schema, value).map((problem) => problem.keyword);

test('a value of the declared type passes and another type is reported once', () => {
  assert.deepEqual(keywords({ type: 'string' }, 'text'), []);
  assert.deepEqual(keywords({ type: 'boolean' }, false), []);
  assert.deepEqual(keywords({ type: 'object' }, {}), []);
  assert.deepEqual(keywords({ type: 'string', minLength: 3 }, 12), ['type']);
  assert.deepEqual(keywords({ type: 'object' }, []), ['type']);
  assert.deepEqual(keywords({ type: 'object' }, null), ['type']);
});

test('oneOf checks the alternative of the same type', () => {
  const schema = { oneOf: [{ type: 'string', minLength: 3 }, { type: 'object', required: ['en'], properties: { en: { type: 'string', minLength: 3 } } }] };
  assert.deepEqual(keywords(schema, 'text'), []);
  assert.deepEqual(keywords(schema, 'ab'), ['minLength']);
  assert.deepEqual(keywords(schema, { en: 'text' }), []);
  assert.deepEqual(keywords(schema, {}), ['required']);
  assert.deepEqual(validateSchema(schema, { en: 'ab' }, 'images[0].alt').map((problem) => problem.path), ['images[0].alt.en']);
  const [problem] = validateSchema(schema, ['text'], 'images[0].alt');
  assert.equal(problem.message, '"images[0].alt" must be of type string or object, but it is of type array.');
});

test('enum accepts listed values only', () => {
  assert.deepEqual(keywords({ enum: ['a', 'b'] }, 'b'), []);
  assert.deepEqual(keywords({ enum: ['a', 'b'] }, 'c'), ['enum']);
});

test('string length is counted in characters, not UTF-16 units', () => {
  const schema = { type: 'string', minLength: 2, maxLength: 3 };
  assert.deepEqual(keywords(schema, 'ab'), []);
  assert.deepEqual(keywords(schema, 'a'), ['minLength']);
  assert.deepEqual(keywords(schema, 'abcd'), ['maxLength']);
  assert.deepEqual(keywords(schema, '\u{1F600}\u{1F600}\u{1F600}'), []);
});

test('pattern and uri format', () => {
  const schema = { type: 'string', format: 'uri', pattern: '^https://' };
  assert.deepEqual(keywords(schema, 'https://example.org/'), []);
  assert.deepEqual(keywords(schema, 'http://example.org/'), ['pattern']);
  assert.deepEqual(keywords(schema, 'not an address'), ['format']);
});

test('array limits, unique items and item schemas', () => {
  const schema = { type: 'array', minItems: 1, maxItems: 2, uniqueItems: true, items: { type: 'string' } };
  assert.deepEqual(keywords(schema, ['a', 'b']), []);
  assert.deepEqual(keywords(schema, []), ['minItems']);
  assert.deepEqual(keywords(schema, ['a', 'b', 'c']), ['maxItems']);
  assert.deepEqual(keywords(schema, ['a', 'a']), ['uniqueItems']);
  assert.deepEqual(validateSchema(schema, ['a', 5]).map((problem) => problem.path), ['[1]']);
});

test('required, unknown and dependent fields of an object', () => {
  const schema = {
    type: 'object',
    additionalProperties: false,
    required: ['name'],
    properties: { name: { type: 'string' }, repository: { type: 'string' }, license: { type: 'string' } },
    dependentRequired: { repository: ['license'] },
  };
  assert.deepEqual(keywords(schema, { name: 'x', repository: 'r', license: 'MIT' }), []);
  assert.deepEqual(keywords(schema, { name: 'x' }), []);
  assert.deepEqual(keywords(schema, {}), ['required']);
  assert.deepEqual(keywords(schema, { name: 'x', extra: 1 }), ['additionalProperties']);
  assert.deepEqual(keywords(schema, { name: 'x', repository: 'r' }), ['dependentRequired']);
});

test('a nested problem names its path and its top-level property', () => {
  const schema = { type: 'object', properties: { sections: { type: 'array', items: { type: 'object', required: ['id'] } } } };
  const [problem] = validateSchema(schema, { sections: [{ id: 'a' }, {}] });
  assert.equal(problem.path, 'sections[1]');
  assert.equal(problem.property, 'sections');
  assert.match(problem.message, /"id" is missing in "sections\[1\]"/);
});

test('a keyword outside the supported subset throws', () => {
  assert.throws(() => validateSchema({ type: 'string', const: 'x' }, 'x'), /"const" is not supported/);
});
