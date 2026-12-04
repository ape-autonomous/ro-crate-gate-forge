// Tests for the Rovo agent actions, run against the same example crates as the merge check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateCrate, listRules, FIXES } from '../src/rovo.js';

const EX = join(dirname(fileURLToPath(import.meta.url)), 'examples');
const read = (p) => readFileSync(join(EX, p), 'utf8');

test('good crate passes, with the profile applied', async () => {
  const out = await validateCrate({ metadata: read('good_crate/ro-crate-metadata.json'), profile: read('pilot_profile.json') });
  assert.equal(out.verdict, 'PASS', JSON.stringify(out.findings));
  assert.equal(out.profileApplied, true);
});

test('broken crate fails and every finding carries a fix', async () => {
  const out = await validateCrate({ metadata: read('broken_crate/ro-crate-metadata.json'), profile: read('pilot_profile.json') });
  assert.equal(out.verdict, 'FAIL');
  assert.ok(out.errors > 0);
  for (const f of out.findings) assert.ok(f.fix, `no fix for ${f.code}`);
});

test('JSON wrapped in a Markdown fence is accepted', async () => {
  const out = await validateCrate({ metadata: '```json\n' + read('good_crate/ro-crate-metadata.json') + '\n```' });
  assert.equal(out.verdict, 'PASS');
});

test('bad input gives a clear message instead of throwing', async () => {
  assert.equal((await validateCrate({ metadata: '{not json' })).verdict, 'INVALID_INPUT');
  assert.equal((await validateCrate({})).verdict, 'INVALID_INPUT');
  assert.equal((await validateCrate({ metadata: '{}', profile: '[' })).verdict, 'INVALID_INPUT');
});

test('list-rules covers every fix', () => {
  assert.equal(listRules().rules.length, Object.keys(FIXES).length);
});

test('URLs turned into Markdown links by the agent are restored', async () => {
  const md = read('good_crate/ro-crate-metadata.json').replace('https://w3id.org/ro/crate/1.2/context', '[https://w3id.org/ro/crate/1.2/context](https://w3id.org/ro/crate/1.2/context)');
  const out = await validateCrate({ metadata: md });
  assert.ok(!out.findings.some((f) => f.code === 'CONTEXT_NOT_ROCRATE'), JSON.stringify(out.findings));
});

test('URLs redacted by the chat platform are not reported as errors', async () => {
  const meta = read('broken_crate/ro-crate-metadata.json').replaceAll('https://w3id.org/ro/crate/1.2/context', '<redacted URL>');
  const prof = read('pilot_profile.json').replace(/"regex":\s*"[^"]*"/, '"regex": "<redacted URL>"');
  const out = await validateCrate({ metadata: meta, profile: prof });
  assert.ok(!out.findings.some((f) => f.code === 'CONTEXT_NOT_ROCRATE' || f.code === 'PROFILE_BAD_IDENTIFIER'), JSON.stringify(out.findings));
  assert.match(out.note, /redacted/);
});

test('typographic quotes from the agent are straightened', async () => {
  const curly = read('good_crate/ro-crate-metadata.json').replace(/"/g, (_, i) => '\u201C');
  const out = await validateCrate({ metadata: curly });
  assert.equal(out.verdict, 'PASS', JSON.stringify(out));
});
