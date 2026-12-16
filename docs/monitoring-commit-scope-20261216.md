# Isolated monitoring commit

This branch starts at `7214ee1` and contains only the main-keyword observer, web evidence persistence, Chrome lower-page scanning/PMax handling, its tests and task documentation. The runtime and supervisor integrations were ported onto that committed baseline rather than copying their complete installed versions.

Uncommitted campaign controls, reservation engine/UI work, lifecycle report archives, session recovery changes, the separate ten-minute bidding schedule and all unrelated source files remain outside this commit. No installed program, advertisement or original working tree is changed by creating this branch.

The operational verification in `main-keyword-web-monitor-20261216.md` describes the deployed release and its existing prerequisites. It is not a claim that this isolated source commit also contains every earlier uncommitted prerequisite. On the isolated tree, the observer, evidence store, Chrome source and existing supervisor tests pass (49 tests); the extension updater passes seven tests using its pinned existing installer-support bytes. No deployment is performed by this commit.

The PC receiver checkout is a local Sites checkout without a Git remote. Its monitor-only deltas and exact baseline hashes are separately preserved in `pc-runtime-patches/main-keyword-monitor-20261216` on the `codex/monitoring-rules-20261216` branch of `junho960809-spec/kits_intranet`. Existing report/service code is not copied wholesale.
