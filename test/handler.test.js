// End-to-end test of the merge check handler with a mocked Bitbucket API backed by the example crates.
// Run with: node --test --experimental-test-module-mocks test/handler.test.js
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const EX = join(dirname(fileURLToPath(import.meta.url)), 'examples');

// In-memory repository: every file under test/examples, keyed by its repo path.
const files = new Map();
(function walk(dir) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p);
    else files.set(relative(EX, p).split('\\').join('/'), readFileSync(p, 'utf8'));
  }
})(EX);
const isDir = (p) => [...files.keys()].some((k) => k.startsWith(p + '/'));

let changed = [];
const res = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
function fakeBitbucket(path) {
  const [p, query = ''] = path.split('?');
  let m;
  if ((m = p.match(/\/pullrequests\/\d+\/diffstat$/))) return res(200, { values: changed.map((c) => ({ new: { path: c } })) });
  if (p.match(/\/pullrequests\/\d+$/)) return res(200, { source: { commit: { hash: 'abc123' } } });
  if ((m = p.match(/\/src\/abc123\/(.*)$/))) {
    const fp = decodeURIComponent(m[1]);
    if (query.includes('format=meta')) {
      if (files.has(fp)) return res(200, { type: 'commit_file' });
      if (isDir(fp)) return res(200, { type: 'commit_directory' });
      return res(404, {});
    }
    return files.has(fp) ? res(200, files.get(fp)) : res(404, 'not found');
  }
  return res(404, {});
}

mock.module('@forge/api', {
  defaultExport: { asApp: () => ({ requestBitbucket: async (path) => fakeBitbucket(path) }) },
  namedExports: {
    // Like the real `route`, refuse parameters that could change the URL path (the bug seen on the first live run).
    route: (s, ...v) => s.reduce((a, x, i) => {
      if (i < v.length && /[\/]|\.\./.test(String(v[i]))) throw new Error('Disallowing path manipulation attempt');
      return a + x + (i < v.length ? v[i] : '');
    }, ''),
    assumeTrustedRoute: (s) => s,
  },
});
const { run } = await import('../src/index.js');
const event = { workspace: { uuid: '{ws}' }, repository: { uuid: '{repo}' }, pullrequest: { id: 7 }, trigger: { type: 'on-merge' } };

test('PR that only touches the good crate is allowed to merge', async () => {
  changed = ['good_crate/data/counts.csv'];
  const out = await run(event);
  assert.equal(out.success, true, out.message);
});

test('PR that touches the broken crate is blocked, with the reasons in the message', async () => {
  changed = ['broken_crate/ro-crate-metadata.json'];
  const out = await run(event);
  assert.equal(out.success, false);
  assert.match(out.message, /FAILED/);
  assert.match(out.message, /FILE_MISSING/);
});

test('PR with no RO-Crate changes passes', async () => {
  changed = ['README.md'];
  const out = await run(event);
  assert.equal(out.success, true);
  assert.match(out.message, /no RO-Crate packages changed/);
});
