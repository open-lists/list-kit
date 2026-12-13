#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { loadValidList, readTags } from '../lib/list.mjs';
import { buildPayload } from '../lib/payload.mjs';
import { resolveSource } from '../lib/publish.mjs';

// Usage: node bin/payload.mjs [list-dir] [--repository owner/name] [--commit sha]
// Prints the request body for the catalog. Run bin/validate.mjs first; this script trusts the files.
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { repository: { type: 'string' }, commit: { type: 'string' } },
});
const dir = positionals[0] ?? '.';
const payload = buildPayload(loadValidList(dir), { tags: readTags(), ...resolveSource(dir, values, process.env) });
console.log(JSON.stringify(payload, null, 2));
