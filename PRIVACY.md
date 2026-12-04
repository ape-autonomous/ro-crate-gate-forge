# RO-Crate Gate: privacy policy

Last updated: 4 December 2026.

- RO-Crate Gate runs entirely on Atlassian Forge, inside Atlassian's infrastructure.
- It reads, with read-only scopes, the pull request, its list of changed files and the files of the RO-Crate data packages at the pull request's source commit, only while a merge check runs.
- It does **not** store any data: no repository content, no personal data, no logs of your files. Nothing is sent outside Atlassian.
- The only output is the pass/fail result and message shown in the pull request's merge check panel.
- Error logs kept by the Forge platform may include file paths from your repository; they are handled under Atlassian's own privacy policy.

## RO-Crate Steward (the companion Rovo agent)

- RO-Crate Steward also runs entirely on Atlassian Forge and requests **no** API scopes.
- Its actions receive only the RO-Crate metadata (and optional lab profile) text that you paste into the Rovo chat, check it in memory and return the findings to Rovo. Nothing is stored and nothing is sent outside Atlassian.
- The Forge log keeps one line per check with the type of the input and its "@context" value, never the metadata itself.
- Your Rovo conversation is handled by Atlassian under its own privacy policy.

Questions: open an issue at https://github.com/ape-autonomous/ro-crate-gate-forge/issues
