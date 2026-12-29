# `src/main/storage-carry/`: what an app stored before it moved sessions

**What lives here.** The one-time carry of an allowed app's browser storage from the partition it used to run in
(`persist:app-<hash>`, [`../../broker/grants/origin-hash.ts`](../../broker/grants/origin-hash.ts)'s `partitionFor`) into the
session websites run in, for an app that now runs there ([`../shell/app-session.ts`](../shell/app-session.ts)'s
`runsAsWebsite`, ADR-0108).

| File | Job |
|---|---|
| `install-storage-carry.ts` | The wiring: the subsystem, the hold on the app's first main-frame page at the web-request owner, the background carries after launch, the clearing of the website session, the record in the profile |
| `carry-gate.ts` | Pure: runs the carry of an origin once, holds every page of it until the carry has ended, queues the carries of the apps nobody has opened, and gives each origin one deadline |
| `carry-runner.ts` | One origin's carry over two `CarrySide`s (a cookie jar and a hidden page each): local storage, then databases, then cookies; all or nothing; never throws |
| `page-code.ts` | The script that runs in the two hidden pages: the IndexedDB and local storage reads and writes and the port to the other page, as one string of plain JavaScript installed under a name made from the carry's nonce |
| `hold-rule.ts` | Pure: which request the hold applies to (a main-frame page of a served origin, not the empty document) |
| `carry-pages.ts` | The Electron half: a hidden view no window holds, at the shell's empty document ([`../../loader/electron/carry-page.ts`](../../loader/electron/carry-page.ts)), the port handed to it, and a cookie jar over a session |
| `cookies.ts` | Pure: whether a cookie of the old partition is the app's own, and how it becomes a cookie to set |
| `marker.ts` | Pure, apart from reading and writing the file: which origins were carried, tried and failed, or began to write and did not end, with the report |
| `old-data.ts` | What the old partition's folder shows was stored, read from disk without opening the session |
| `report.ts` | Pure: the counts and the named problems one carry produced, and the line that sums them |

The hidden page's preload is [`../../preload/storage-carry.ts`](../../preload/storage-carry.ts).

**What it depends on.** `electron` (`install-storage-carry.ts`, `carry-pages.ts`), [`../sessions/web-request-owner.ts`](../sessions/web-request-owner.ts)
(the hold), [`../shell/app-session.ts`](../shell/app-session.ts) (whether the app runs as a website) and
[`../shell/lock-navigation.ts`](../shell/lock-navigation.ts), [`../../loader/electron/`](../../loader/electron/) (the empty
document, which origins the shell serves and when that changes), [`../../broker/grants/origin-hash.ts`](../../broker/grants/origin-hash.ts) and
[`../../broker/adapters/atomic-write.ts`](../../broker/adapters/atomic-write.ts).

**What it must never import.** The broker's grants, the renderer, or the app loader's install path: it moves bytes of storage
and decides nothing about what an app may do.

**Owner stream.** `install`.

**Electron dependence.** Tied to Electron in `install-storage-carry.ts` and `carry-pages.ts`. The gate, the runner, the script
and the planning are pure and run in unit tests against `fake-indexeddb`.

**Why it is so** is in [`DESIGN.md`](DESIGN.md): read it only when changing a decision there.
