# `src/main/loading-screen/`: the screen over a protocol page that is still loading

**What lives here.** The decision about when a tab is covered by its protocol's loading screen, and the
overlay that draws it. `loading-screen-watch.ts` follows one tab's `webContents`: from a moment after a
main-frame navigation to an address that has a screen starts until that page's document is ready, it asks for
the screen through the tab's slot queue ([`../overlays/tab-slots.ts`](../overlays/tab-slots.ts), the `cover`
slot). `loading-screen-overlay.ts` declares the overlay (a `pane` cover on the `page` surface), words it from the
protocol's descriptor, and follows the steps of the load it covers; `screen-steps.ts` words the stretches only the shell sees, from `page-activity.ts`: what the tab's page has asked for since its navigation began, told by `page-watch.ts` from the network events of the tab's session. `page-ready.ts` carries one fact from the watcher to the overlay when a cover closes: that the page's document was ready. `install-loading-screen.ts` wires the watcher to every tab. `load-progress-store.ts` keeps the steps the verifier host reports for each load (`onLoadProgress(host, partition, route, listener)`), for the screen to draw and, once a load ends, for a bug report to tell. The page is
[`../../renderer/overlay/loading-screen/`](../../renderer/overlay/loading-screen/); the words come from a
protocol's `loadingScreen` in its descriptor, or in the claim of an integration that serves the scheme ([`../../protocols/README.md`](../../protocols/README.md)), found by
`ProtocolAddresses.loadingScreenFor`. A screen a claim gives is worded `by <integration's name>` (`LoadingScreenView.by`), under the words the integration chose and never in place of them: the screen shows who is speaking.

**What it depends on.** [`../overlays/`](../overlays/) (`overlay-types.ts`, `tab-slots.ts`); [`../verifier/partition.ts`](../verifier/partition.ts) (`requestPartition`, the partition a main-frame request to the address is filed under), [`../verifier/load-steps-check.ts`](../verifier/load-steps-check.ts) (`LOAD_ROUTES`, the routes a load travels), and for the installer [`../verifier/verifier-subsystem.ts`](../verifier/verifier-subsystem.ts) (`loadRouteOf`, the route of a tab's page); [`../sessions/web-request-owner.ts`](../sessions/web-request-owner.ts) (the events of a tab's requests), [`../shell/state/integration-wait.ts`](../shell/state/integration-wait.ts) (`callsServing`, for the installer alone) and [`../../loader/`](../../loader/) (`electron/app-partitions.ts`: how an origin is served);
[`../../protocols/`](../../protocols/) (`address.ts` for the addresses, `protocol.ts` for the `LoadingScreen` type);
[`../verifier/name-scheme-events.ts`](../verifier/name-scheme-events.ts), [`../verifier/node-signals.ts`](../verifier/node-signals.ts) (scheme, node start);
[`../../protocols/`](../../protocols/) also, for what `load-progress-store.ts` reads: `address.ts`'s `ADDRESSES`, `resolution/load-order.ts`'s `BUILTIN_ROW_IDS` and `rowNameOf`, `resolution/records.ts`'s `RESOLVER_TITLES`, and the `LoadStep` and `LoadSteps` types of `resolution/progress.ts`; [`../../integrations/registry-model.ts`](../../integrations/registry-model.ts) (the `IntegrationEntry` type and `OTHER_NAMES_KEY`: the rows of the registry that `load-progress-store.ts` is handed); [`../diagnostics/diagnostics-facts.ts`](../diagnostics/diagnostics-facts.ts) (the `LoadReading` type only);
[`../sad-tab/sad-tab-text.ts`](../sad-tab/sad-tab-text.ts) (`ADDRESS_LIMIT`); [`../shell/`](../shell/)
(`window-registry.ts` and `shell-installers.ts`, types only).

**What it must never import.** The renderer, a protocol's code (only the descriptors in `address.ts`), or a
value from the rest of the shell: the shell lists this feature (`overlays/overlays.ts`, `shell-installers.ts`),
not the other way round.

**Owner stream.** `shell`.

**Electron dependence.** Tied to Electron only at the edge: the watcher listens for `did-start-navigation`,
`did-redirect-navigation`, `did-navigate`, `dom-ready`, `did-fail-load`, `did-stop-loading`, `render-process-gone`
and `destroyed`. The rule it applies, and the overlay's validation, need nothing of it.

**Why it is so** is in [`DESIGN.md`](DESIGN.md): read it only when changing a decision there.
