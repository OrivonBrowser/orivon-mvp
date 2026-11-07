# `src/main/loading-screen/`: the screen over a protocol page that is still loading

**What lives here.** The decision about when a tab is covered by its protocol's loading screen, and the
overlay that draws it. `loading-screen-watch.ts` follows one tab's `webContents`: from a moment after a
main-frame navigation to an address that has a screen starts until that page's document is ready, it asks for
the screen through the tab's slot queue ([`../overlays/tab-slots.ts`](../overlays/tab-slots.ts), the `cover`
slot). `loading-screen-overlay.ts` declares the overlay (a `pane` cover on the `page` surface), words it from the
protocol's descriptor, and follows the steps of the load it covers; `screen-steps.ts` adds the one step only the shell knows. `install-loading-screen.ts` wires the watcher to every tab. `load-progress-store.ts` keeps the steps the verifier host reports for each load (`onLoadProgress(host, partition, route, listener)`), for the screen to draw and, once a load ends, for a bug report to tell. The page is
[`../../renderer/overlay/loading-screen/`](../../renderer/overlay/loading-screen/); the words come from a
protocol's `loadingScreen` in its descriptor ([`../../protocols/README.md`](../../protocols/README.md)), found by
`ProtocolAddresses.loadingScreenFor`.

**What it depends on.** [`../overlays/`](../overlays/) (`overlay-types.ts`, `tab-slots.ts`); [`../verifier/partition.ts`](../verifier/partition.ts) (`requestPartition`, the partition a main-frame request to the address is filed under), [`../verifier/load-steps-check.ts`](../verifier/load-steps-check.ts) (`LOAD_ROUTES`, the routes a load travels), and for the installer [`../verifier/verifier-subsystem.ts`](../verifier/verifier-subsystem.ts) (`loadRouteOf`, the route of a tab's page);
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

**The screen draws a load's steps in one way, and a protocol or an integration words only its own line.** The decision is [`ADR-TBD`](../../../docs/decisions/ADR-TBD-the-core-owns-a-loads-steps-and-a-provider-says-one-line.md). Once the verifier host has reported the load, the page shows a ruler of the stages the load has (Name, Content, Page, and Connection first when it waited on a tunnel), the one step being done with who does it, the time it has taken and a thin bar, and one line of the steps of that stage that failed before (for a page being fetched, the sources the content stage tried before the one it fetches from, since a source that stalls or refuses fails there and the page step belongs to the one that served). A stage is done when its steps ended and one is done, current when it holds the step shown, asking when the walk stopped to ask the person (also after the load ended on that offer), failed when the load ended in it. The step shown is the last one running or asking, else the last one listed. The bar is the fraction a source reported, else the share of the step's limit gone by, else a hairline sliding; it is gone for a step that failed. Which steps there are, in which order, and what each says is the registry's and the host's ([`../../protocols/resolution/progress.ts`](../../protocols/resolution/progress.ts)); a provider's line reaches the screen as the step's detail and cannot add, reorder or end a step. Until the first report the screen is the protocol's own line and a sliding bar. A name served by a protocol that words no screen shows "Loading" and the steps.

**Main appends "Showing the page" once the load ended well.** The host's last step is the document sent; the cover stays until the page's own document is ready, which is the stretch only the shell sees, so [`screen-steps.ts`](screen-steps.ts) lists it as a running page step from when the last other step ended. It is added only after the load ended well: while the document is still being fetched the fetch is the step shown, and a load that failed gains nothing.

**The overlay follows the load of the address it shows, and hands the page its steps after the show.** It listens to [`load-progress-store.ts`](load-progress-store.ts) for the host of the address, the partition of the page ([`../verifier/partition.ts`](../verifier/partition.ts)'s `requestPartition` for a main-frame request) and the route the tab's requests travel (the watcher asks with it: `loadRouteOf`, the tunnel of the profile the tab's page runs in, else `direct`; an ask without one follows `direct`), so the same name opened direct in one tab and through a tunnel in another is two loads and neither shows the other's steps, and moves to the host of a newer navigation. What the store holds goes out as an event once the show is out (with the show itself when a store tells at once), never before it: a page that is warm already would take an earlier report for the previous load's. The watcher follows a redirect (`ipfs.orivon/<name>` to the name's own origin) so the host followed is the one the load is reported under. The ask carries the time the navigation began. A load that had ended before it is ignored: the plain screen stands until a load that started with the navigation reports, so a page served from a mount kept from an earlier visit never shows that visit's ended steps (the host gives a page load served from a finished mount a load of its own). A load still going is followed whenever it began, since the document is served from it, and a load the screen follows is followed to the end it reaches by serving the page (one that failed was cut short by the navigation that replaced it, and is not shown): a reload, or a second navigation to the address, while the first load goes joins that load in the host, and a mount a shell read began and the document joins is the document's own. Some shell reads mount a name before the tab's document asks for it: the install plan's read of an app's manifest and the on-the-fly reader's, both through the verifier's `mount` request in the origin's own partition. When such a mount is over, for more than a few seconds, by the time the document comes, it is not that document's load: the host gives the document a load of its own, which begins with the document and lists its page step, so the screen follows it like any other. The first visit's hook mounts after the navigation began, so its load is followed, over or not by the time the document comes.

**A screen that is up and asked for the same address again keeps its steps.** A reload, a second navigation to the address, and the reload that follows a grant the person answered while the page loaded (`../install/manifest-hint.ts`, `../verifier/unchecked-source.ts`) all begin a navigation under a cover that already draws the load's steps. The overlay keeps its subscription, the steps it was given and its page when the host, partition and route are the ones it follows, takes the new navigation's time as the cutoff above, and hands the page the steps in the show itself. A typed address leaves from an endpoint (`ipfs.orivon/<name>`) that redirects to the name's own origin, and both read as the same address: the subscription moves to the new host and the steps stay. The plain view is only for a cover shown anew, or one moved to another site or route, and the steps stay until the new navigation's own load reports.

**The page keeps the ruler, the step and the bar in place and moves only what changed.** A tick every second rewrites the time and the bar's width and nothing else, so what a reader or a screen reader is on is not rebuilt. The view stays, hidden, between two covers and its page cannot tell it is hidden, so the overlay's `closed` hook sends the page a last `stop` event (the overlay host lets a handler send from that hook) and the page stops its tick until the next show. The only live region is a visually hidden sentence naming the stage and the step, written when either changes; a tick or a new line from a source never changes it. Every string is drawn as text, since a step's label can carry a document path a page link chose, and a long name or line is cut with an ellipsis and read whole from its `title`. With reduced motion the hairline pulses where it slid and the bar fills without a transition.

**The store keeps what the host last said of a load, and a report is told only the kind of name.** [`load-progress-store.ts`](load-progress-store.ts) holds the latest `LoadSteps` for each (host, partition, route): while a load goes however long it takes, for 60 s after it ended, and at most 64 loads, the one told of longest ago dropped first, so nothing grows without bound. A message of an earlier load, or one that follows the end of its own, is dropped (the screen never goes back). A watcher is told what is kept as soon as it has the unsubscribe in hand (a microtask after it subscribes, never inside the call, so a watcher may unsubscribe on the first steps it is told), and each message after; one that throws does not keep the others from being told. A verifier host that goes down or to sleep ends the loads it was running as failed, a running step stopped, through [`../verifier/load-progress-events.ts`](../verifier/load-progress-events.ts): nothing else would end them, and a screen would wait for them. The report's list of the last 20 loads that ended is made when the end arrives and is kept apart from the screen's, so the screen forgetting a load does not erase it. It carries no address: the report's `diagnostics` block promises none, so a load is given as the namespace of a protocol every Orivon has built in (`.eth`, `ipfs:`, `ipns:`, `bzz:`, else `installed`), its outcome, its time, and for each step its stage, how it ended and how long it took, with `by` only when it is the words of a built-in resolver or row of the load order and `installed` otherwise (an installed integration names itself, and a resolver's title may join its name to a built-in's). Never the host, the partition, a step's label or the line a step said, which can name the page or a file. The filling of the report's reader is in [`../verifier/load-progress-events.ts`](../verifier/load-progress-events.ts).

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
