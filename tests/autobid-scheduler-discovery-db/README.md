# Isolated due discovery candidate

Run `tests/autobid-scheduler-discovery-db/run-isolated.sh`. The script creates a fresh socket-only PostgreSQL instance, loads guarded review candidates, runs synthetic tests, then removes it. No role has execution grants on the candidate RPC.

The first page captures the greatest existing rule UUID as a high-water mark; subsequent cursors carry it and the last scanned UUID. UUID order is deterministic and a 1000-row scan cap fails visibly if no eligible item can be returned. This is not a snapshot: inserts under the high-water mark and changes behind the cursor can be missed; inserts above the watermark wait for a later tick. Claim revalidates all authority and fences duplicates, but it does not prove complete discovery. A durable snapshot/job ledger and missed-tick monitoring need separate design before operation.

The clock ledger serializes pages and refuses backwards observed time, the wrong slot, and more than 60 seconds of lateness, including time checks before and after scanning. It cannot detect a clock moving backwards and recovering between observations. This candidate calls eligibility under transaction locks and is unsuitable for production scale without lock/performance review; no timer, DB adapter, grants, or external provider is installed.
