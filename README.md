# RO-Crate Gate for Bitbucket (Forge app)

**Stop broken research data packages before they are merged.**

Research teams increasingly ship data as *packaged data objects* ([RO-Crate](https://www.researchobject.org/ro-crate/)): a folder of files plus an `ro-crate-metadata.json` that says what each file is, who made it, under which licence and how it was produced. A package can look fine and still be missing files, carry a malformed date or identifier, or lack the provenance a project agreed to record. Those faults are cheap to fix at review time and expensive to fix at publication.

RO-Crate Gate is a Forge app with a **Bitbucket custom merge check**. On every push to a pull request and again when someone tries to merge it, it:

1. reads the pull request's changed files (diffstat);
2. finds every RO-Crate affected by the change (a changed metadata file, or a changed file inside a crate);
3. validates each crate at the pull request's source commit against **RO-Crate 1.2** rules and an optional **project profile** (`.crate-gate/profile.json` in the repository);
4. returns pass/fail to Bitbucket with a short, actionable message, so a failing package blocks the merge.

## What it checks
- **RO-Crate 1.2 core rules:** metadata descriptor (`CreativeWork`, `about`, `conformsTo`), Root Data Entity (`Dataset`, ISO 8601 `datePublished`, `name`, `description`, `license`), every File/Dataset linked through `hasPart`, every relative `@id` present in the repository at that commit, no path escaping the crate, no duplicate `@id`s, and no dangling references.
- **Project profile** (optional): required properties per entity type, required provenance (`CreateAction`/`UpdateAction`), identifier formats (for example DOI URLs). See [`examples-repo/.crate-gate/profile.json`](examples-repo/.crate-gate/profile.json).

## Category
Apps for Specialized Industries: research data management in the life sciences and other data-intensive research.

## Run the tests (no Atlassian account needed)
```
npm install
npm test
```
`test/checker.test.js` runs the rules against synthetic crates: the good one passes, and all eight planted defects in the broken one are reported. `test/handler.test.js` runs the merge check handler end to end against a mocked Bitbucket API.

## Install on your Bitbucket workspace
```
npm install -g @forge/cli
forge login                 # uses your own Atlassian API token
forge register              # writes the app id into manifest.yml
forge deploy
forge install --product bitbucket
```
Then in the repository go to **Repository settings → Merge checks**, enable *RO-Crate acceptance check*, and open a pull request that changes a crate.

## Companion Rovo agent: RO-Crate Steward (`steward/`)

A second Forge app, because Forge does not allow Bitbucket workspace scopes and Jira/Confluence site scopes in one app. It adds a `rovo:agent` with two `action` modules:

- `validate-crate`: checks pasted `ro-crate-metadata.json` text (and an optional `.crate-gate/profile.json`) with **the same rule engine** as the merge check and returns each finding with a plain-language fix;
- `list-rules`: lists every rule the merge check enforces.

Researchers ask Rovo, in Jira or Confluence, why a package would fail and how to fix it before opening a pull request. The agent requests no API scopes. `steward/src/checker.js` and `steward/src/rovo.js` are copies of `src/`; `test/steward.test.js` fails if they drift.

```
cd steward
forge deploy -e production
forge install -p jira -s <your-site>.atlassian.net -e production   # needs Rovo enabled on the site
```

## How it is built
- `src/checker.js`: pure rule engine (no I/O). It is a port of the open-source [zuse-crate-check](https://github.com/ape-autonomous/zuse-crate-check) Python tool.
- `src/index.js`: `bitbucket:mergeCheck` handler that reads the pull request, the diffstat and the file tree through `api.asApp().requestBitbucket`.
- Scopes: `read:pullrequest:bitbucket`, `read:repository:bitbucket`. The app reads only; it never writes to the repository.
- Synthetic data only: no participant or laboratory data is used anywhere.

## AI disclosure
Built with AI assistance (Claude, by Anthropic) and reviewed by the author.

## Licence
MIT.
