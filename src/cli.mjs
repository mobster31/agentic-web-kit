#!/usr/bin/env node
// Usage: node src/cli.mjs manifest|network|links <file.json> [--front-man NAME]
import { readFileSync } from 'node:fs';
import { validateManifest, validateNetwork, validateLinks } from './validator.mjs';
const [kind, file, ...rest] = process.argv.slice(2);
if (!['manifest', 'network', 'links'].includes(kind) || !file) { console.error('usage: validate manifest|network|links <file.json> [--front-man NAME]'); process.exit(2); }
let doc;
try { doc = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { console.error(`cannot read JSON: ${e.message}`); process.exit(2); }
const fm = rest[rest.indexOf('--front-man') + 1];
const res = kind === 'manifest' ? validateManifest(doc) : kind === 'links' ? validateLinks(doc) : validateNetwork(doc, { frontMan: rest.includes('--front-man') ? fm : undefined });
for (const w of res.warnings) console.log(`warning ${w.code} ${w.path}: ${w.message}`);
for (const e of res.errors) console.log(`error   ${e.code} ${e.path}: ${e.message}`);
console.log(res.valid ? `OK ${file}` : `INVALID ${file} (${res.errors.length} error(s))`);
process.exit(res.valid ? 0 : 1);
