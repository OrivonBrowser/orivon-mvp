# `src/main/scheme-routing/`: a link opens in the app the person chooses

**What lives here.** The part of [ADR-0072](../../../docs/decisions/ADR-0072-a-link-scheme-an-app-declares-opens-in-the-app-the-person-chooses.md)
and of [ADR-0161](../../../docs/decisions/ADR-0161-link-scheme-handlers-are-integrations.md): a link of a scheme an app lists in its
manifest's `protocols` (`magnet:`), or that an installed integration declares, goes to that app's page.

| File | Job |
|---|---|
| `app-directory.ts` | Which apps may take a scheme: one loaded this session that holds a grant and lists the scheme, or one installed as an integration that declares it, which needs no grant for that scheme |
| `scheme-choices.ts` | The app chosen for each scheme, read and written as the active row of the scheme in the registry of integrations (memory only in a private session, where a later choice in its registry ends the app remembered for the scheme); `choicesOf` names the schemes an origin holds by a choice the browser remembers, not those an installed integration of it takes, which is what the site's Delete forgets |
| `migrate-scheme-choices.ts` | Moves the `scheme-handlers.json` an earlier version kept into the registry once, leaving it as `scheme-handlers.json.bak`; `openSchemeChoices` picks the registry or memory for this run |
| `open-url-queue.ts` | The links not yet taken by an app's page: held up to 16 and two minutes, handed to the page shown for them |
| `in-place-links.ts` | `activeInPlaceRow`: the scheme's active row when it is an installed link-scheme integration that declares `opens: 'payment'` and is not revoked, and the `InPlaceLinks` type the payments side gives main (`open(row, url, from)`) |
| `scheme-routing.ts` | What the external-link gate calls (`LinkRouting`) and what the control channel reaches (`SchemeHost`): choose, remember, queue, `requestSchemeHandler`, `isSchemeHandler`, the hand-over to an installed row that reads the scheme's links in place, and `handsToSystem`: whether the scheme's choice is to go straight to the system's app (the gate reads it, and asks for the person's press first) |
| `show-app.ts` | Shows the tab already on the app, else opens one in the window the link came from. A link from a tab set to a tunnel goes only to a tab in that tunnel |
| `grant-watch.ts` | Ending an app's last grant forgets the choices the browser remembers for it; a scheme an installed integration takes stays |
| `install-scheme-routing.ts` | Wires all of the above to the running shell and publishes `ctx.schemeHost` |

**What it depends on.** [`../sessions/external-links.ts`](../sessions/external-links.ts) (the gate's types and the scheme rules),
[`../shell/`](../shell/) (`WindowRegistry`, the questions, `ShellServices`), [`../../broker/`](../../broker/) (types and origins),
[`../registry.ts`](../registry.ts) (`publishSchemeHost`), and the registry of integrations: the type of its service and
[`../integrations/link-scheme-rows.ts`](../integrations/link-scheme-rows.ts), which says what a row of a scheme means, and
[`../integrations/builtins/link-schemes.ts`](../integrations/builtins/link-schemes.ts) for the id of the built-in row that has a handler.

**What it must never import.** [`../shell/tabs.ts`](../shell/tabs.ts) or [`../shell/tab-view.ts`](../shell/tab-view.ts).

[`DESIGN.md`](DESIGN.md) holds why a link set to the system's app still needs a press.

**Owner stream.** `shell`.

**Electron dependence.** Only `install-scheme-routing.ts` is tied to Electron (through the types it is given); every other file imports
no `electron` and is unit tested with fakes.

## Design notes

**A page has no push channel, so it waits.** `orivon.app.onOpenUrl` starts a long poll of `app.nextOpenUrl`
([`../../preload/surface/open-url.ts`](../../preload/surface/open-url.ts)); the shell answers null after 25 s and the page asks
again. A wait ends, answering null, when its tab starts a new page or is destroyed, so a link is never handed to a document that is
gone; the queue keeps it for the next page.

**An installed row is the consent, for its own scheme.** The install question named the scheme, so the site of an installed, switched-on,
unrevoked `link-scheme` row is a candidate for that scheme with no capability grant: the question offers it, `isSchemeHandler` sees it, and
`requestSchemeHandler` asks the person about it. A manifest's `protocols` is only a request, so an app that lists a scheme and has no row is
a candidate only while it holds a grant. The control channel asks the host (`SchemeHost.declares`) before it refuses a site with no grant, for the
scheme asked about, or for any scheme when the call names none (`nextOpenUrl`).

**The tab is chosen before the link is handed over.** The link goes to the page of the tab brought to the front, and waits
for it between two waits or while it loads, in a new view too if the tab gets one. A page shown that has never listened leaves the link to one of the app that does.

**The question needs a click or key press the browser saw in the tab**, and spends it: the preload's check of the gesture
runs in the page's own process.

**The candidate is checked at the moment of delivery, not only when the question was drawn.** The person decided against a list read
earlier, and an app can lose its grant, or its row, meanwhile.

**One or two apps are buttons, more are a list.** The panel's row holds four buttons, so with more than two candidates the question
is a single-choice list ([`../shell/external-link-prompt.ts`](../shell/external-link-prompt.ts)) with the system's app selected,
and the box that makes the pick the default stays. The list holds seven apps. *Provisional*: see the ADR.

**An installed row can take a link instead of an app.** A link-scheme integration that declares `opens: 'payment'` is read in place: its own
hosted page is asked what the link asks (`LINK_PAYMENT_0_1`) and the browser opens the payment sheet on the tab. The gate asks
`LinkRouting.inPlace` before it asks which app should open the link; the answer is no while an app is chosen, so a chosen app keeps its link,
and no while the active row is a built-in, is off or is revoked. The row is given the link's text alone, never the page that held it, and
the gate has already read the link with the scheme's grammar.

**A choice is a row, and taking it back is going to the built-in.** `SchemeChoices` keeps the calls the site deletion, the site
archive, the permissions list and the grant watch were written against; each reads or changes the scheme's exclusive key in the
registry. The first built-in row of the key (for `bitcoin:` the payment sheet, otherwise 'Ask each time') is active while no app is chosen. A change the Integrations page makes
reaches the listeners of `onChange` only when it changes which app is active.

**The file moves once.** `scheme-handlers.json` is read at the first start that finds it, its choices go into the registry in
one change, and it is renamed `.bak`; when the registry refuses the change the file stays, so the next start tries again.
