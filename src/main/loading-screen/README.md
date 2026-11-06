# `src/main/loading-screen/`: the screen over a protocol page that is still loading

**What lives here.** The decision about when a tab is covered by its protocol's loading screen, and the
overlay that draws it. `loading-screen-watch.ts` follows one tab's `webContents`: from a moment after a
main-frame navigation to an address that has a screen starts until that page's document is ready, it asks for
the screen through the tab's slot queue ([`../overlays/tab-slots.ts`](../overlays/tab-slots.ts), the `cover`
slot). `loading-screen-overlay.ts` declares the overlay (a `pane` cover on the `page` surface) and words it from the
protocol's descriptor. `install-loading-screen.ts` wires the watcher to every tab. `load-progress-store.ts` keeps the steps the verifier host reports for each load (`onLoadProgress(host, partition, listener)`), for the screen to draw and, once a load ends, for a bug report to tell. The page is
[`../../renderer/overlay/loading-screen/`](../../renderer/overlay/loading-screen/); the words come from a
protocol's `loadingScreen` in its descriptor ([`../../protocols/README.md`](../../protocols/README.md)), found by
`ProtocolAddresses.loadingScreenFor`.

**What it depends on.** [`../overlays/`](../overlays/) (`overlay-types.ts`, `tab-slots.ts`);
[`../../protocols/`](../../protocols/) (`builtin.ts` for the addresses, `protocol.ts` for the `LoadingScreen` type);
[`../verifier/name-scheme-events.ts`](../verifier/name-scheme-events.ts) (the one value it takes from the verifier: when a `.eth` name's scheme is learned);
[`../../protocols/`](../../protocols/) also, for what `load-progress-store.ts` reads: `builtin.ts`'s `BUILTIN_PROTOCOLS` and `BUILTIN_ADDRESSES`, `protocol.ts`'s `namespacesOf` (a value), `resolution/load-order.ts`'s `BUILTIN_ROW_IDS` and `rowNameOf`, `resolution/records.ts`'s `RESOLVER_TITLES`, and the `LoadStep` and `LoadSteps` types of `resolution/progress.ts`; [`../diagnostics/diagnostics-facts.ts`](../diagnostics/diagnostics-facts.ts) (the `LoadReading` type only);
[`../sad-tab/sad-tab-text.ts`](../sad-tab/sad-tab-text.ts) (`ADDRESS_LIMIT`); [`../shell/`](../shell/)
(`window-registry.ts` and `shell-installers.ts`, types only).

**What it must never import.** The renderer, a protocol's code (only the descriptors in `builtin.ts`), or a
value from the rest of the shell: the shell lists this feature (`overlays/overlays.ts`, `shell-installers.ts`),
not the other way round.

**Owner stream.** `shell`.

**Electron dependence.** Tied to Electron only at the edge: the watcher listens for `did-start-navigation`,
`did-redirect-navigation`, `did-navigate`, `dom-ready`, `did-fail-load`, `did-stop-loading`, `render-process-gone`
and `destroyed`. The rule it applies, and the overlay's validation, need nothing of it.

## Design notes

**The store keeps what the host last said of a load, and a report is told only the kind of name.** [`load-progress-store.ts`](load-progress-store.ts) holds the latest `LoadSteps` for each (host, partition): while a load goes however long it takes, for 60 s after it ended, and at most 64 loads, the one told of longest ago dropped first, so nothing grows without bound. A message of an earlier load, or one that follows the end of its own, is dropped (the screen never goes back). A watcher is told what is kept as soon as it has the unsubscribe in hand (a microtask after it subscribes, never inside the call, so a watcher may unsubscribe on the first steps it is told), and each message after; one that throws does not keep the others from being told. A verifier host that goes down or to sleep ends the loads it was running as failed, a running step stopped, through [`../verifier/load-progress-events.ts`](../verifier/load-progress-events.ts): nothing else would end them, and a screen would wait for them. The report's list of the last 20 loads that ended is made when the end arrives and is kept apart from the screen's, so the screen forgetting a load does not erase it. It carries no address: the report's `diagnostics` block promises none, so a load is given as the namespace of a protocol every Orivon has built in (`.eth`, `ipfs:`, `ipns:`, `bzz:`, else `installed`), its outcome, its time, and for each step its stage, how it ended and how long it took, with `by` only when it is the words of a built-in resolver or row of the load order and `installed` otherwise (an installed integration names itself, and a resolver's title may join its name to a built-in's). Never the host, the partition, a step's label or the line a step said, which can name the page or a file. The filling of the report's reader is in [`../verifier/load-progress-events.ts`](../verifier/load-progress-events.ts).

**A taken app update words the cover for its tabs, and it shows at once.** `../install/update-cover.ts` asks the same `{ url, text }` for every open tab of the app
the moment the person says yes, with no 300 ms wait (the wait is the watcher's, not the slot's), and claims the tab's cover so the protocol's screen for the
reload that follows stays off until the new page is ready.

**A first visit's sheet words the cover under it.** `{ url, text: { title, detail, busy } }` is shown as given, for an address no protocol has a
screen for, and `claim.ts` keeps the protocol's own screen off that tab while the sheet is up ([`../app-setup/`](../app-setup/README.md)).

**A scheme learned while it shows words it again.** A `.eth` name is shown as its plain origin, with ENS's
neutral title, until the verifier host reports which network its records point to, which it does before it
fetches any content. The overlay keeps the last address it was shown and, on `onNameSchemeChange`, sends the page a
new view: title and address from the protocol of the learned scheme, or only the address when a caller brought its own words.

**The screen waits 300 ms.** A load that finishes sooner (a cached site, a reload) never flashes it. The wait
restarts when a newer navigation to a screened address begins before the screen is up; once it is up, a newer
one changes its address at once.

**Only the new page's own `dom-ready` takes it away.** The previous page's `dom-ready` can land after the new
navigation started, so the watcher counts one only after a main-frame commit (`did-navigate`) of the navigation
it armed for. For a single-page app the screen stays until its deferred bundle has run, which is the blank
stretch it exists for. A failure other than `ERR_ABORTED` (a navigation replaced by a newer one), a stop, a
redirect to an address with no screen, a crashed renderer and a destroyed tab all take it away; the load-error
sheet then takes over for a failure.

**It lies under every sheet and prompt, on purpose.** A page blocked on `alert()` never reaches `dom-ready`, and
a sign-in sheet or a permission prompt may be what the load is waiting for. The cover layer, not the watcher,
keeps them on top ([`../overlays/README.md`](../overlays/README.md)).

**It takes no focus and has no button.** The person's keyboard stays in the address bar or the page, and the
overlay's `request` accepts no command. Escape closes nothing, because the cover is not what the person is
reading.
