# `src/main/page-install/`: a page asks the browser to add a package

**What lives here.** The browser's side of `orivon.integrations.install`. `page-install-host.ts` is the host the control channel calls: it reads
the person's own press in the sending tab, the tab, the private-window switch and the asker's limits, turns the address and the hash into
what the install of "Add from a site..." takes, and answers `installed`, `updated`, `cancelled` or `refused`. `install-address.ts` reads the
address a page may name, `<scheme>://<name>` of a scheme an integration serves whose addresses name a content identifier outright (`ipfs://<cid>` and
`bzz://<reference>` are examples), as that integration spells it, into the origin the files are served at, and the hash's shape.
`install-rules.ts` holds the two limits a page cannot argue with: one sheet at a time in a tab, and three dismissals by one site in a
session. `sheet-view.ts` builds what the sheet says, as data, from what the install found once the files were fetched and checked.
`install-sheet-overlay.ts` draws it under the address bar and decides when Add may answer, `install-bubble-overlay.ts` is the bubble that
follows (Open and Manage, and it goes by itself), and `install-page-install.ts` wires the host into the shell. The pages that draw both are
[`../../renderer/overlay/install-sheet/`](../../renderer/overlay/install-sheet/) and
[`../../renderer/overlay/install-bubble/`](../../renderer/overlay/install-bubble/). The plan, the fetch and the checks are not here: they are
[`../integrations/`](../integrations/)'s, run with a `page` on the request (`page-install.ts`, `package-replace.ts`).

**What it depends on.** [`../integrations/`](../integrations/) (the runner and, as types, what its sheet is handed), [`../overlays/`](../overlays/)
(`overlay-types.ts`, `tab-slots.ts`, `key-quiet.ts`, `press-gate.ts`), [`../site-settings/site-popups.ts`](../site-settings/site-popups.ts) (the person's own press),
[`../shell/`](../shell/) (the window, its tabs and the installers), [`../pages/internal-pages.ts`](../pages/internal-pages.ts) (where the bubble's buttons go),
[`../privacy/site-of.ts`](../privacy/site-of.ts) (the registrable domain a dismissal is counted under),
[`../../protocols/`](../../protocols/) (the address of a content origin), [`../browsing/scheme-content.ts`](../browsing/scheme-content.ts) (what an address of a claimed scheme names) and [`../verifier/verifier-subsystem.ts`](../verifier/verifier-subsystem.ts) (`verifierCanonical`, how its integration spells it), [`../../integrations/package-name.ts`](../../integrations/package-name.ts),
[`../../broker/transport/install-host.ts`](../../broker/transport/install-host.ts) (the interface this implements).

**What it must never import.** The renderer, or a value from the control channel's dispatch: the transport calls the host, never the other
way round. Nothing here reads a flag, an answer or a word from the page's request beyond the three fields of it.

**Owner stream.** `shell`.

**Electron dependence.** Tied to Electron at the edge: the press is read from a tab's input, the sheet and the bubble are overlay views, and the
watch is a `WebContents`' navigation. The rules, the address reading and the sheet's words need nothing of it.

See [`DESIGN.md`](DESIGN.md) for why the code has this shape.
