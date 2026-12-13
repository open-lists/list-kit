#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { publishList } from '../lib/publish.mjs';

// Usage: node bin/publish.mjs [list-dir] [--repository owner/name] [--commit sha]
// Environment: CATALOG_URL (default https://katalog.nks-hub.cz), GITHUB_REPOSITORY,
// ACTIONS_ID_TOKEN_REQUEST_URL + ACTIONS_ID_TOKEN_REQUEST_TOKEN in GitHub Actions,
// or CATALOG_TOKEN for a local trial against a test catalog.
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { repository: { type: 'string' }, commit: { type: 'string' } },
});
process.exitCode = await publishList(positionals[0] ?? '.', values);
