# `src/shared/`: helpers needed on both sides of a trust boundary

**Three files, and small by design.** It exists so that Rule 3 of
[`code-guidelines.md`](../../docs/development/code-guidelines.md) has a legal answer.

| File | Why more than one side needs it |
|---|---|
| [`chrome-object.ts`](chrome-object.ts) | The script that gives a document the `chrome.loadTimes`, `chrome.csi` and `chrome.app` of Chromium: `src/preload/chrome-object.ts` runs it in a tab's top frame, and `src/main/shell/frame-chrome-object.ts` in the frames below, where no preload runs |
| [`datagram-batch.ts`](datagram-batch.ts) | The format in which several UDP datagrams cross between the broker and a page's preload as one message: its types for both, its two functions for the broker. The page's own end is in [`../preload/surface/main-world-udp.ts`](../preload/surface/main-world-udp.ts), which is serialised into the page and can import nothing |
| [`file-turns.ts`](file-turns.ts) | Which calls are file calls and the turns they take, counted the same way by the page before it sends one and by the broker before it runs one |

**What lives here.** Pure, dependency-free helpers that **more than one stream genuinely needs**
and that no single stream can own: byte and string utilities, encoding primitives, small
data-structure helpers.

**What it depends on.** Nothing.

**What it must never import.** **Anything.** Not `electron`, not `node:*`, not a package, not
[`src/contracts/`](../contracts/), not another `src/` directory. A helper that needs any of
those belongs to a stream, not here.

**Owner stream.** None; it is **change-controlled**, the way [`src/contracts/`](../contracts/)
is. A change here goes in its **own PR and merges first**, never mixed with an implementation
([`parallel-work.md`](../../docs/development/parallel-work.md) §3). One edit here can touch every stream at once,
which is the whole reason for the ceremony.

---

## Why it exists

[`src/broker/`](../broker/) must never import [`src/preload/`](../preload/) or the Node shim (the package [`@orivon/shim`](https://github.com/OrivonBrowser/orivon-shim)), and
neither may import `src/broker/`, because importing the broker would hand renderer-side code main-process
authority. Those boundaries are load-bearing and are not going to be relaxed.

The consequence is that a helper both sides need had **nowhere legal to live**, so whichever
stream wrote it second was forced to write a second copy. That is the one case where Rule 3
("one implementation per idea") could not be followed. This directory is the answer to it. The shim is built in its own repository and cannot import this one,
so a helper it shares with the broker is a copy in each; the boundary this directory serves is the one
inside this repository, between the broker and the preload.

`src/contracts/` cannot serve the purpose: `npm run check:contracts` deliberately fails the
build if anything there references code outside itself, and runtime helpers are not contracts.

## The bar for putting something here

**Two callers on opposite sides of a boundary.** Not one. Not two callers in the same stream;
those belong in that stream, next to their use.

Moving a helper here is not free: it becomes change-controlled, it gains a second stream that
can break, and it is harder to delete. Weigh that against the duplication it removes.
[`CLAUDE.md`](../../CLAUDE.md) Rule 7 still applies: no abstractions for elegance alone.

**Same shape is not the same reason.** Two functions that look alike but answer to different
requirements are not duplicates, and merging them here creates a coupling that has to be undone
later. Extract when the *reason* is shared.

## Known candidates

**No other.** Every duplicate found in the tree so far sat inside a single directory and belongs
there: `concat`/`encodeField`, for instance, both live in
[`policy/bytes.ts`](../broker/policy/bytes.ts), because both callers are in `src/broker/policy/`.
Nothing else in the current tree crosses the `src/broker/` <-> `src/preload/` boundary this directory
exists to serve.
