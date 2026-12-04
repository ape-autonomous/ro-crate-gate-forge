// Forge bitbucket:mergeCheck: blocks a pull request whose RO-Crate data packages fail the acceptance rules.
import api, { route, assumeTrustedRoute } from '@forge/api';
import { checkCrate, summarize } from './checker.js';
export { validateCrate, listRules } from './rovo.js';

const MANIFEST = 'ro-crate-metadata.json';
const PROFILE_PATH = '.crate-gate/profile.json'; // optional pilot profile in the repository

async function bb(path) {
  return api.asApp().requestBitbucket(path);
}

// `route` refuses a parameter containing '/', so a repository file path is encoded segment by segment.
// Segments that could move up the URL ('.', '..', empty) are rejected before building the route.
function srcRoute(ws, repo, commit, path, query = '') {
  const segs = path.split('/');
  if (segs.some((s) => s === '' || s === '.' || s === '..')) throw new Error(`unsafe repository path: ${path}`);
  const enc = (s) => encodeURIComponent(s);
  return assumeTrustedRoute(`/2.0/repositories/${enc(ws)}/${enc(repo)}/src/${enc(commit)}/${segs.map(enc).join('/')}${query}`);
}

async function getText(ws, repo, commit, path) {
  const res = await bb(srcRoute(ws, repo, commit, path));
  return res.ok ? res.text() : null;
}

async function pathExists(ws, repo, commit, path, kind) {
  let r;
  try { r = srcRoute(ws, repo, commit, path, '?format=meta'); } catch { return false; }
  const res = await bb(r);
  if (!res.ok) return false;
  const meta = await res.json();
  return kind === 'dir' ? meta.type === 'commit_directory' : meta.type === 'commit_file';
}

async function changedPaths(ws, repo, prId) {
  const paths = new Set();
  let res = await bb(route`/2.0/repositories/${ws}/${repo}/pullrequests/${prId}/diffstat?pagelen=500`);
  for (let page = 0; res.ok && page < 10; page++) {
    const data = await res.json();
    for (const v of data.values || []) if (v.new && v.new.path) paths.add(v.new.path);
    if (!data.next) break;
    const next = new URL(data.next);
    res = await bb(route`/2.0/repositories/${ws}/${repo}/pullrequests/${prId}/diffstat?page=${next.searchParams.get('page')}&pagelen=500`);
  }
  return [...paths];
}

// A crate is affected if its metadata file changed, or a file inside a crate directory changed.
async function affectedCrates(ws, repo, commit, paths) {
  const roots = new Set();
  const probed = new Map();
  for (const p of paths) {
    const parts = p.split('/');
    parts.pop();
    for (let n = parts.length; n >= 0; n--) {
      const dir = parts.slice(0, n).join('/');
      if (!probed.has(dir)) probed.set(dir, await pathExists(ws, repo, commit, dir ? `${dir}/${MANIFEST}` : MANIFEST, 'file'));
      if (probed.get(dir)) { roots.add(dir); break; }
    }
  }
  return [...roots];
}

export const run = async (event) => {
  const ws = event.workspace.uuid;
  const repo = event.repository.uuid;
  const prId = event.pullrequest.id;
  try {
    const prRes = await bb(route`/2.0/repositories/${ws}/${repo}/pullrequests/${prId}`);
    if (!prRes.ok) return { success: false, message: `RO-Crate gate could not read the pull request (HTTP ${prRes.status}).` };
    const pr = await prRes.json();
    const commit = pr.source.commit.hash;

    const crates = await affectedCrates(ws, repo, commit, await changedPaths(ws, repo, prId));
    if (!crates.length) return { success: true, message: 'RO-Crate gate: no RO-Crate packages changed in this pull request.' };

    const profileText = await getText(ws, repo, commit, PROFILE_PATH);
    let profile = null;
    if (profileText) {
      try { profile = JSON.parse(profileText); } catch { return { success: false, message: `RO-Crate gate: ${PROFILE_PATH} is not valid JSON.` }; }
    }

    const results = [];
    for (const root of crates) {
      const text = await getText(ws, repo, commit, root ? `${root}/${MANIFEST}` : MANIFEST);
      let doc;
      try { doc = JSON.parse(text); } catch { results.push({ crate: root, items: [{ level: 'ERROR', code: 'META_INVALID_JSON', entity: null, message: 'metadata is not valid JSON' }] }); continue; }
      const items = await checkCrate(doc, { root, profile, exists: (p, kind) => pathExists(ws, repo, commit, p, kind) });
      results.push({ crate: root, items });
    }
    const errors = results.some((r) => r.items.some((i) => i.level === 'ERROR'));
    return { success: !errors, message: summarize(results) };
  } catch (err) {
    console.error(err);
    return { success: false, message: 'RO-Crate gate hit an unexpected error; see the app logs.' };
  }
};
