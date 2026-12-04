// RO-Crate 1.2 acceptance rules (port of ZUSE crate_check, https://github.com/ape-autonomous/zuse-crate-check).
// Pure function: the caller supplies the parsed metadata, the crate root and an async `exists(path, kind)` probe,
// so the same code runs in Forge (Bitbucket API) and in local tests (filesystem).

const ISO_DATE = /^\d{4}(-\d{2}(-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?)?)?$/;

const asList = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);
const ids = (v) => asList(v).filter((x) => x && typeof x === 'object' && '@id' in x).map((x) => x['@id']);
const types = (e) => asList(e['@type']);
const isRelative = (uri) => !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(uri) && !uri.startsWith('#');

function joinPath(root, rel) {
  const parts = (root ? root.split('/') : []).filter(Boolean);
  for (const p of decodeURIComponent(rel).split('/')) {
    if (p === '' || p === '.') continue;
    if (p === '..') {
      if (!parts.length) return null; // escapes the crate root
      parts.pop();
    } else parts.push(p);
  }
  return parts.join('/');
}

export async function checkCrate(doc, { root = '', exists, profile = null } = {}) {
  const items = [];
  const add = (level, code, message, entity = null) => items.push({ level, code, entity, message });

  if (!doc || typeof doc !== 'object') {
    add('ERROR', 'META_INVALID_JSON', 'ro-crate-metadata.json is not a JSON object');
    return items;
  }
  if (!('@context' in doc)) add('ERROR', 'NO_CONTEXT', 'metadata has no @context');
  else if (!JSON.stringify(doc['@context']).includes('w3id.org/ro/crate/'))
    add('WARNING', 'CONTEXT_NOT_ROCRATE', '@context does not reference an RO-Crate context');
  const graph = doc['@graph'];
  if (!Array.isArray(graph)) {
    add('ERROR', 'NO_GRAPH', 'metadata has no @graph array');
    return items;
  }

  const byId = new Map();
  for (const e of graph) {
    if (!e || typeof e !== 'object' || !('@id' in e)) { add('ERROR', 'ENTITY_NO_ID', 'an entity in @graph has no @id'); continue; }
    if (byId.has(e['@id'])) add('ERROR', 'DUPLICATE_ID', 'two entities share the same @id', e['@id']);
    byId.set(e['@id'], e);
  }

  const desc = byId.get('ro-crate-metadata.json');
  if (!desc) { add('ERROR', 'NO_DESCRIPTOR', 'no metadata descriptor with @id "ro-crate-metadata.json"'); return items; }
  if (!types(desc).includes('CreativeWork')) add('ERROR', 'DESCRIPTOR_TYPE', 'descriptor @type must be CreativeWork', 'ro-crate-metadata.json');
  if (!ids(desc.conformsTo).some((c) => c.startsWith('https://w3id.org/ro/crate/')))
    add('WARNING', 'DESCRIPTOR_CONFORMSTO', 'conformsTo should be a versioned permalink https://w3id.org/ro/crate/<version>', 'ro-crate-metadata.json');
  const about = ids(desc.about);
  if (about.length !== 1) { add('ERROR', 'DESCRIPTOR_ABOUT', 'descriptor must have one "about" pointing to the Root Data Entity', 'ro-crate-metadata.json'); return items; }

  const rootId = about[0];
  const rootE = byId.get(rootId);
  if (!rootE) { add('ERROR', 'ROOT_MISSING', `descriptor points to "${rootId}" but no such entity exists`); return items; }
  if (!types(rootE).includes('Dataset')) add('ERROR', 'ROOT_TYPE', 'Root Data Entity @type must be Dataset', rootId);
  const dp = rootE.datePublished;
  if (typeof dp !== 'string' || !ISO_DATE.test(dp)) add('ERROR', 'ROOT_DATEPUBLISHED', `datePublished must be one ISO 8601 string (found ${JSON.stringify(dp)})`, rootId);
  else if (dp.length < 10) add('WARNING', 'ROOT_DATE_PRECISION', 'datePublished should have at least day precision', rootId);
  for (const p of ['name', 'description', 'license'])
    if (!(p in rootE)) add('WARNING', `ROOT_NO_${p.toUpperCase()}`, `Root Data Entity should have "${p}"`, rootId);

  const reachable = new Set();
  const stack = [rootId];
  while (stack.length) {
    const cur = stack.pop();
    for (const child of ids((byId.get(cur) || {}).hasPart)) if (!reachable.has(child)) { reachable.add(child); stack.push(child); }
  }
  for (const [eid, e] of byId) {
    const t = types(e);
    const isFile = t.includes('File') || t.includes('MediaObject');
    const isDir = t.includes('Dataset') && eid !== rootId;
    if (!isFile && !isDir) continue;
    if (!reachable.has(eid)) add('ERROR', 'NOT_IN_HASPART', 'data entity is not linked from the Root Data Entity via hasPart', eid);
    if (isRelative(eid) && exists) {
      const path = joinPath(root, eid);
      if (path === null) add('ERROR', 'PATH_ESCAPES_CRATE', 'relative @id points outside the crate root', eid);
      else if (!(await exists(path, isFile ? 'file' : 'dir')))
        add('ERROR', isFile ? 'FILE_MISSING' : 'DIR_MISSING', `${isFile ? 'File' : 'Dataset'} entity has no ${isFile ? 'file' : 'directory'} at this path`, eid);
      else if (isDir && !eid.endsWith('/')) add('WARNING', 'DIR_NO_SLASH', 'directory @id should end with "/"', eid);
    }
  }
  for (const child of reachable) if (!byId.has(child)) add('ERROR', 'HASPART_DANGLING', 'hasPart references an entity that is not in the graph', child);

  for (const [eid, e] of byId)
    for (const [k, v] of Object.entries(e)) {
      if (k.startsWith('@') || ['hasPart', 'about', 'conformsTo'].includes(k)) continue;
      for (const ref of ids(v)) if (ref.startsWith('#') && !byId.has(ref)) add('WARNING', 'REF_UNDESCRIBED', `"${k}" references "${ref}", which is not described in the graph`, eid);
    }

  if (profile) {
    for (const [typ, props] of Object.entries(profile.required || {})) {
      const targets = typ === 'RootDataset' ? [rootId] : [...byId.keys()].filter((i) => types(byId.get(i)).includes(typ));
      for (const i of targets)
        for (const p of props) {
          const v = byId.get(i)[p];
          if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length))
            add('ERROR', 'PROFILE_MISSING', `pilot profile requires "${p}" on ${typ}`, i);
        }
    }
    if (profile.require_provenance && ![...byId.values()].some((e) => types(e).some((t) => t === 'CreateAction' || t === 'UpdateAction')))
      add('ERROR', 'PROFILE_NO_PROVENANCE', 'pilot profile requires a CreateAction/UpdateAction describing how the data was produced');
    for (const pat of profile.identifier_patterns || []) {
      const rx = new RegExp(pat.regex);
      for (const [i, e] of byId)
        if (types(e).includes(pat.type))
          for (const val of asList(e.identifier)) {
            const v = val && typeof val === 'object' ? val['@id'] : val;
            if (typeof v === 'string' && !rx.test(v)) add('ERROR', 'PROFILE_BAD_IDENTIFIER', `identifier "${v}" does not match ${pat.name}`, i);
          }
    }
  }
  return items;
}

export function summarize(results, limit = 950) {
  // results: [{ crate, items }]
  const errors = results.reduce((n, r) => n + r.items.filter((i) => i.level === 'ERROR').length, 0);
  const warnings = results.reduce((n, r) => n + r.items.filter((i) => i.level === 'WARNING').length, 0);
  let msg = errors
    ? `RO-Crate check FAILED: ${errors} error(s), ${warnings} warning(s) in ${results.length} crate(s).`
    : `RO-Crate check passed: ${results.length} crate(s), ${warnings} warning(s).`;
  for (const r of results)
    for (const i of r.items.filter((x) => x.level === 'ERROR')) {
      const line = ` [${r.crate || '.'}] ${i.code}${i.entity ? ' ' + i.entity : ''}: ${i.message}.`;
      if (msg.length + line.length > limit) return msg + ' …';
      msg += line;
    }
  return msg;
}
