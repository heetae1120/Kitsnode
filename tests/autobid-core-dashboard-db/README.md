# Isolated dashboard read candidate

`run-isolated.sh` creates a disposable socket-only PostgreSQL database; the SQL refuses installation without the fixture sentinel. This is not a migration and grants no execution privilege to application roles. It does not connect to production, schedule execution, or send bids. The execution ledger uses a 10-minute slot, and the legacy five-minute control ledger is not read here.

The RPC locks the authenticated actor/session, ownership, connection and rule through the existing candidate guard, then locks control state and reads the unified execution ledger within the same transaction. All writers must honor that lock protocol. The operator registry argument must be server-derived, never browser-controlled. Lock conflicts fail closed. Attempt reasons are mapped to fixed text rather than returning untrusted content; the original reason and after-stop semantics need an explicit reviewed API contract.

`running`, `inFlight`, `afterStop`, and `applied` are retained rather than hidden. The current review-only HTTP validator rejects running/applied and strips inFlight/afterStop; this candidate is therefore **not connected** to that endpoint. A reviewed adapter and UI contract must support these fields and distinguish synthetic from real provider results before integration. No production permission or data access is configured here.
