// Runs the checker against the synthetic crates of zuse-crate-check (copied into test/examples).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkCrate, summarize } from '../src/checker.js';

const EX = join(dirname(fileURLToPath(import.meta.url)), 'examples');
const profile = JSON.parse(readFileSync(join(EX, 'pilot_profile.json'), 'utf8'));
const fsExists = (base) => async (p, kind) => {
  try { const s = statSync(join(base, p)); return kind === 'dir' ? s.isDirectory() : s.isFile(); } catch { return false; }
};
const run = async (name) => {
  const base = join(EX, name);
  const doc = JSON.parse(readFileSync(join(base, 'ro-crate-metadata.json'), 'utf8'));
  return checkCrate(doc, { root: '', profile, exists: fsExists(base) });
};

test('good crate passes with no findings', async () => {
  const items = await run('good_crate');
  assert.deepEqual(items, []);
});

test('broken crate reports every planted defect', async () => {
  const codes = new Set((await run('broken_crate')).map((i) => i.code));
  for (const c of ['ROOT_DATEPUBLISHED', 'ROOT_NO_LICENSE', 'FILE_MISSING', 'NOT_IN_HASPART', 'REF_UNDESCRIBED',
    'PROFILE_MISSING', 'PROFILE_NO_PROVENANCE', 'PROFILE_BAD_IDENTIFIER']) assert.ok(codes.has(c), `missing ${c}`);
});

test('path escaping the crate root is an error', async () => {
  const doc = { '@context': 'https://w3id.org/ro/crate/1.2/context', '@graph': [
    { '@id': 'ro-crate-metadata.json', '@type': 'CreativeWork', about: { '@id': './' }, conformsTo: { '@id': 'https://w3id.org/ro/crate/1.2' } },
    { '@id': './', '@type': 'Dataset', name: 'x', description: 'x', license: 'CC0', datePublished: '2026-12-04', hasPart: [{ '@id': '../secret.txt' }] },
    { '@id': '../secret.txt', '@type': 'File' }] };
  const items = await checkCrate(doc, { root: '', exists: async () => true });
  assert.ok(items.some((i) => i.code === 'PATH_ESCAPES_CRATE'));
});

test('summary message stays within the merge check limit', async () => {
  const items = await run('broken_crate');
  const msg = summarize([{ crate: 'data/pkg', items }, { crate: 'other', items }], 300);
  assert.ok(msg.startsWith('RO-Crate check FAILED'));
  assert.ok(msg.length <= 302);
});
