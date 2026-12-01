# Isolated scheduler integration candidate

Run `tests/autobid-scheduler-db/run-isolated.sh`. This creates a disposable socket-only PostgreSQL cluster, loads isolated review schemas, and deletes it on exit. All accounts and provider responses are synthetic; no external network is used.

Discovery deliberately uses a trusted in-memory fixture, not a production due-query implementation. The tests exercise the scheduler, calculation and adapter orchestration, and real isolated claim/consume/stop/result SQL, including duplicate ticks and server/database slot disagreement. They do not establish provider atomicity, real clock synchronization, deployment readiness, or operational discovery.
