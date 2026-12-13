#!/usr/bin/env node
import { loadValidList, readLock } from '../lib/list.mjs';
import { writeReadme } from '../lib/readme.mjs';

// Usage: node bin/readme.mjs [list-dir]
// Rewrites README.md from list.json, entries/, catalog.lock.json and stats.json.
const dir = process.argv[2] ?? '.';
writeReadme(dir, loadValidList(dir), readLock(dir));
