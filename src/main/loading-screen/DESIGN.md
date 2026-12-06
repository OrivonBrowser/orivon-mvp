# `src/main/loading-screen/`: design

**It lies under every sheet and prompt, on purpose.** A page blocked on `alert()` never reaches `dom-ready`, and
a sign-in sheet or a permission prompt may be what the load is waiting for. The cover layer, not the watcher,
keeps them on top ([`../overlays/README.md`](../overlays/README.md)).

**It takes no focus and has no button.** The person's keyboard stays in the address bar or the page, and the
overlay's `request` accepts no command. Escape closes nothing, because the cover is not what the person is
reading.

**A report names a name resolver of the browser's own, and nothing the person added.** `load-progress-store.ts` is handed the rows of the registry (`ShippedRows`, by `../verifier/load-progress-events.ts`) and reads them at each load that ends: the namespace and the name of each row the browser ships are what a report may carry, beside the address schemes of the browser's protocols (a protocol row's scheme is its key) and the load order's own words (the names the load rows of a shipped declaration go by are the ones a step says it was done by). A row the browser ships is a built-in one, or one a packet of the build's list adds at a profile's first start (`ListedRowIds`, read from `src/packages/preinstalled.ts` by the wiring, never from a package): every build carries those rows, so naming one tells nothing of the person (*provisional*: the owner's read of that rule settles it). Whatever the person added is `installed`, however it is called.
