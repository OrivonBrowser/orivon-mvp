# Design notes: sessions

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**[`worker-settle.ts`](worker-settle.ts): the bounds, the retry and the held worker script (`ADR-0113`).** Each wait is bounded (`website-workers-subsystem.ts`'s `LIMITS`, *provisional*): a bound that runs out leaves the origin unsettled, its worker's answers without grants and a report note (`origin-unsettled`), and the next attempt follows after a delay doubling from 3 s to a minute. A worker script the shell served is held by `../verifier/partition-stamp.ts`'s `installWorkerScriptGuard` until the origin settles (`app-workers.ts`'s `holdsWorkerScript`) and cancelled after 20 s, so a registration never races the removal. A first visit loads its tab as the app without waiting for the removal. A page opened and closed wholly between two looks of the settling (when the serving begins, and when the host has been heard) is not seen.
