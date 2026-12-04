// Rovo actions for the RO-Crate Gate agent. They reuse the same rule engine as the Bitbucket merge check,
// so a researcher can ask Rovo why a package fails, and how to fix it, before opening a pull request.
import { checkCrate } from './checker.js';

const MAX_INPUT = 200_000; // characters; RO-Crate metadata files are small JSON documents

// One plain-language fix per finding code, so the agent's advice matches what the merge check enforces.
export const FIXES = {
  META_INVALID_JSON: 'Make ro-crate-metadata.json a single valid JSON object (check commas, quotes and brackets).',
  NO_CONTEXT: 'Add "@context": "https://w3id.org/ro/crate/1.2/context" at the top level.',
  CONTEXT_NOT_ROCRATE: 'Point "@context" at an RO-Crate context, e.g. https://w3id.org/ro/crate/1.2/context.',
  NO_GRAPH: 'Put every entity in a top-level "@graph" array.',
  ENTITY_NO_ID: 'Give every entity in @graph an "@id".',
  DUPLICATE_ID: 'Merge or rename the entities that share the same "@id".',
  NO_DESCRIPTOR: 'Add the metadata descriptor: {"@id": "ro-crate-metadata.json", "@type": "CreativeWork", "about": {"@id": "./"}, "conformsTo": {"@id": "https://w3id.org/ro/crate/1.2"}}.',
  DESCRIPTOR_TYPE: 'Set the descriptor\'s "@type" to "CreativeWork".',
  DESCRIPTOR_CONFORMSTO: 'Set the descriptor\'s "conformsTo" to {"@id": "https://w3id.org/ro/crate/1.2"}.',
  DESCRIPTOR_ABOUT: 'Give the descriptor exactly one "about": {"@id": "./"} pointing at the Root Data Entity.',
  ROOT_MISSING: 'Add the Root Data Entity (usually "@id": "./", "@type": "Dataset") that the descriptor points to.',
  ROOT_TYPE: 'Set the Root Data Entity\'s "@type" to "Dataset".',
  ROOT_DATEPUBLISHED: 'Write "datePublished" as one ISO 8601 string, e.g. "2026-12-04".',
  ROOT_DATE_PRECISION: 'Give "datePublished" at least day precision (YYYY-MM-DD).',
  ROOT_NO_NAME: 'Add a "name" to the Root Data Entity.',
  ROOT_NO_DESCRIPTION: 'Add a "description" to the Root Data Entity.',
  ROOT_NO_LICENSE: 'Add a "license" to the Root Data Entity, e.g. {"@id": "https://spdx.org/licenses/CC-BY-4.0"}.',
  NOT_IN_HASPART: 'List this file or folder in the Root Data Entity\'s "hasPart" (or in a sub-Dataset that is).',
  HASPART_DANGLING: 'Either describe this entity in @graph or remove it from "hasPart".',
  PATH_ESCAPES_CRATE: 'Use a path inside the crate folder; "../" may not leave the crate root.',
  FILE_MISSING: 'Commit the file at this path, or remove its entity from the metadata.',
  DIR_MISSING: 'Commit the folder at this path, or remove its entity from the metadata.',
  DIR_NO_SLASH: 'End folder "@id"s with "/", e.g. "raw/".',
  REF_UNDESCRIBED: 'Add an entity to @graph for this "#..." reference (a person, organisation or instrument).',
  PROFILE_MISSING: 'Add the property the lab profile requires on this entity.',
  PROFILE_NO_PROVENANCE: 'Add a CreateAction that names the instrument or script ("instrument"), its inputs ("object") and the produced files ("result").',
  PROFILE_BAD_IDENTIFIER: 'Write the identifier in the format the lab profile requires, e.g. a DOI as https://doi.org/10.xxxx/yyyy.',
};

function parse(text, what) {
  if (text == null || text === '') return { value: null };
  if (typeof text === 'object') return { value: text };
  if (typeof text !== 'string' || text.length > MAX_INPUT) return { error: `${what} must be JSON text of at most ${MAX_INPUT} characters.` };
  // Agents often wrap pasted JSON in a Markdown code fence.
  // They may also turn URLs into Markdown links ([url](url)), which would change "@context" and identifiers.
  const clean = text.trim().replace(/^```[a-zA-Z]*\s*/, '').replace(/```$/, '').trim()
    .replace(/\[([^\]\n]*)\]\((https?:\/\/[^)\s]+)\)/g, '$2');
  try { return { value: JSON.parse(clean) }; } catch (e) {
    // Seen live: the agent retyped the JSON with typographic quotes. Retry with straight quotes.
    try { return { value: JSON.parse(clean.replace(/[“”„‟]/g, '"').replace(/[‘’]/g, "'")), requoted: true }; }
    catch { return { error: `${what} is not valid JSON: ${e.message}` }; }
  }
}

// Seen live: the chat platform can replace URLs in action inputs with a marker such as "<redacted URL>".
// A redacted value cannot be judged, so findings that depend on one are dropped and reported instead.
const REDACTED = /<redacted[^>]*>/i;
const isRedacted = (v) => REDACTED.test(JSON.stringify(v ?? ''));

// Action validate-crate: inputs { metadata, profile? } as JSON text.
export async function validateCrate(payload) {
  const meta = parse(payload?.metadata, 'metadata');
  if (meta.error) return { verdict: 'INVALID_INPUT', message: meta.error };
  if (!meta.value) return { verdict: 'INVALID_INPUT', message: 'Paste the content of ro-crate-metadata.json as the metadata input.' };
  const prof = parse(payload?.profile, 'profile');
  if (prof.error) return { verdict: 'INVALID_INPUT', message: prof.error };
  const redactedCount = (JSON.stringify(meta.value).match(new RegExp(REDACTED, 'gi')) || []).length +
    (JSON.stringify(prof.value ?? '').match(new RegExp(REDACTED, 'gi')) || []).length;
  // Log only the shape of what the agent passed (no content), to diagnose agent-side reformatting.
  console.log(JSON.stringify({ action: 'validate-crate', metadataType: typeof payload?.metadata, redactedCount, requoted: Boolean(meta.requoted || prof.requoted) }));

  let profile = prof.value;
  if (profile && Array.isArray(profile.identifier_patterns))
    profile = { ...profile, identifier_patterns: profile.identifier_patterns.filter((p) => !isRedacted(p.regex)) };

  // No repository here, so file presence is not probed; the merge check does that against the commit.
  const items = await checkCrate(meta.value, { root: '', profile });
  const contextRedacted = isRedacted(meta.value['@context']);
  const kept = items.filter((i) =>
    !(i.code === 'CONTEXT_NOT_ROCRATE' && contextRedacted) &&
    !(i.code === 'PROFILE_BAD_IDENTIFIER' && REDACTED.test(i.message)));
  const findings = kept.map((i) => ({ ...i, fix: FIXES[i.code] || null }));
  const errors = findings.filter((f) => f.level === 'ERROR').length;
  let note = 'Checked against RO-Crate 1.2' + (prof.value ? ' and the supplied lab profile' : '') +
    '. Whether listed files exist is checked by the Bitbucket merge check against the pull request commit, not here.';
  if (redactedCount)
    note += ` ${redactedCount} URL(s) reached the checker as "<redacted URL>" (removed by the chat platform); checks that depend on them were skipped, and the merge check will judge them.`;
  return { verdict: errors ? 'FAIL' : 'PASS', errors, warnings: findings.length - errors, profileApplied: Boolean(prof.value), findings, note };
}

// Action list-rules: what the gate checks, so the agent can answer "what will the merge check require?".
export function listRules() {
  return {
    standard: 'RO-Crate 1.2 (https://w3id.org/ro/crate/1.2)',
    rules: Object.entries(FIXES).map(([code, fix]) => ({ code, fix })),
    labProfile: 'Optional .crate-gate/profile.json in the repository: "required" properties per @type (RootDataset for the root), "require_provenance", and "identifier_patterns" (regex per @type).',
  };
}
