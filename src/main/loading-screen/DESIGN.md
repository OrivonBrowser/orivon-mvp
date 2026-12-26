# `src/main/loading-screen/`: design

**It lies under every sheet and prompt, on purpose.** A page blocked on `alert()` never reaches `dom-ready`, and
a sign-in sheet or a permission prompt may be what the load is waiting for. The cover layer, not the watcher,
keeps them on top ([`../overlays/README.md`](../overlays/README.md)).

**It takes no focus and has no button.** The person's keyboard stays in the address bar or the page, and the
overlay's `request` accepts no command. Escape closes nothing, because the cover is not what the person is
reading.

**A report names a name resolver of the browser's own, and nothing the person added.** `load-progress-store.ts` is handed the rows of the registry (`ShippedRows`, by `../verifier/load-progress-events.ts`) and reads them at each load that ends: the namespace and the name of each row the browser ships are what a report may carry, beside the address schemes of the browser's protocols (a protocol row's scheme is its key) and the load order's own words (the names the load rows of a shipped declaration go by are the ones a step says it was done by). A row the browser ships is a built-in one, or one a packet of the build's list adds at a profile's first start (`ListedRowIds`, read from `src/packages/preinstalled.ts` by the wiring, never from a package): every build carries those rows, so naming one tells nothing of the person (*provisional*: the owner's read of that rule settles it). Whatever the person added is `installed`, however it is called.

**The screen always says what is happening now, never what has happened.** Most of a load is not the verifier host's to tell: before its first report, once the document is sent, and all of the load of an app, whose files the shell itself answers (from the saved copy, or one by one, each checked). [`screen-steps.ts`](screen-steps.ts) words those stretches as one running step after whatever the host said, by Orivon unless a row is serving files:

| What goes on | The line |
|---|---|
| The tab is made ready, the page is asked for | "Getting this tab ready to ask for the page", "Asked for the page; waiting for the first answer", or that a node is connecting |
| An app is opened | "Reading the copy saved on this computer", or "Asking for its page; every file is checked" |
| The document is here and has asked for nothing | "The page is here; reading which files it needs" |
| Files are on their way | "5 of 37 files in (117 KB); fetching /src/main.js": the file waited for longest; those that did not come are counted beside it |
| Every file has ended | "All 37 files are in (1.2 MB); running its code", or which file did not come and why |
| The page's code waits | "The page is asking <what the call waits on>", or that a question over the tab waits for the person |

A load that a newer navigation cut short leaves no line: the screen goes back to the page being opened until the new load says how it goes.

The step's clock starts again with each of them, so the time beside it is the time of what is going on. The column holds about 53 characters, so the words that matter are in them; a path comes last and is what a cut takes. There is no bar for files, since the total grows as the page finds more.

**What a page asks for is heard from the browser, not from the server.** [`page-activity.ts`](page-activity.ts) counts files, not requests (a file asked for again is one, and no longer failed when it comes), takes an answer of the site's own that a file is not there for an answer, and leaves out what the page dropped or an extension refused. [`page-watch.ts`](page-watch.ts) listens only from the start of a navigation to an address with a screen until its page is ready, because each listener costs a request a trip through the main process. An app is heard the same way: an address with a screen runs where websites run, and the verifier relays its requests to the app's handler, so its files are requests of the tab like those of any page, though the host counts none of them. The host's own counts (`steps.files`) stay what a report tells, give the bytes of a file while it is still being sent, and stand in where the browser told nothing.

**The screen waits 300 ms.** A load that finishes sooner (a cached site, a reload) never flashes it. The wait
restarts when a newer navigation to a screened address begins before the screen is up; once it is up, a newer
one changes its address at once. The same holds when the load replaces the tab's view (a website that becomes an app once it is allowed): the
watcher of the new view takes the cover over from the old one's, so the screen tells of the new load as it starts and never leaves the last line of the old one. A new
view that starts no load within the same 300 ms (a tab put to sleep) loses the cover.
