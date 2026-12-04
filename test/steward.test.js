// The Rovo agent app (steward/) ships copies of the rule engine; they must stay identical to the merge check's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
for (const f of ['checker.js', 'rovo.js'])
  test(`steward/src/${f} matches src/${f}`, () => {
    const norm = (p) => readFileSync(join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
    assert.equal(norm(`steward/src/${f}`), norm(`src/${f}`), 'run: cp src/checker.js src/rovo.js steward/src/');
  });
