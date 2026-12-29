# `src/main/auth/`: the sign-in sheets an HTTP server asks for and the certificates a connection shows

**What lives here.** What a tab can be asked, each answered in a sheet over that tab:

| Question | Files |
|---|---|
| A username and password for a server (HTTP 401) | `login-handler.ts` (the `login` event), `auth-queue.ts` (pending challenges and the rules that limit them), `auth-text.ts` (what the sheet says), `auth-sheet-overlay.ts` (the `auth-sheet` overlay), `auth-state.ts` (the process's one queue, and saving a remembered password once it worked) |
| A username and password for the system's proxy (HTTP 407), by a page, by a host process or by a request of main's own | `proxy-sign-ins.ts` (the answers and the one question a proxy), `proxy-login.ts` (a challenge as Electron hands it over), `proxy-sheet.ts` (the sheet for one), `proxy-trial.ts` (the one request that finds out whether the proxy takes a new answer), `proxy-sign-in-state.ts` (the process's one record, its tabs and listeners, and what a local node is given) |
| A client certificate | `client-certificate.ts` (the `select-client-certificate` event, which asks through `ask-chooser.ts`) |
| Which of a short list | `ask-chooser.ts` (`askChooser(window, tabId, spec)`), `chooser-store.ts`, `chooser-overlay.ts` (the `chooser` overlay); the device chooser reuses it |
| What certificate a page came over | `note-certificate.ts` (called from the session's one verify proc), `certificate-cache.ts`, `certificate-view.ts`, `certificate-overlay.ts` (the `certificate` overlay), `certificate-open.ts` (the `site.certificate` command and the site-info row) |

`install-auth.ts` is the installer `../shell/shell-installers.ts` runs at start. The pages are in
[`../../renderer/overlay/`](../../renderer/overlay/) (`auth-sheet/`, `chooser/`, `certificate/`).

**What it depends on.** `electron` (types, and `clipboard` in `certificate-real.ts`), [`../shell/`](../shell/)
(`ShellInstaller`, `ShellServices`, `ShellWindow`), [`../integration-host/host-view.ts`](../integration-host/host-view.ts) (`isIntegrationHost`), [`../overlays/`](../overlays/) (`OverlayDef`, `requestSlot`),
[`../passwords/vault.ts`](../passwords/vault.ts), [`../../broker/policy/origin.ts`](../../broker/policy/origin.ts), and [`../verifier/remembered-verdict.ts`](../verifier/remembered-verdict.ts) (`install-auth.ts` asks it whether a certificate failure may be a verdict the network service kept, which the sheet then says).

**What it must never import.** [`../shell/tabs.ts`](../shell/tabs.ts) or [`../shell/tab-view.ts`](../shell/tab-view.ts).

**Owner stream.** `shell`.

**Electron dependence.** The installer, `tab-load.ts`, `certificate-real.ts` and `auth-sheet-real.ts` are tied to
Electron; every other file imports no `electron` value and runs under plain Vitest.

## Design notes

**A challenge already answered gets no sheet.** `handleLogin` returns at once when the event's default was prevented. The
loopback front of a routed app answers its own proxy's `407` from a listener added ahead of this one
([`../route/`](../route/README.md)), and a sheet asking the person for that proxy's password would be wrong.

**A server's challenge that is not from a tab keeps Electron's answer, which is no.** An extension's page, a guest, a shell
view and a main-process fetch reach `login` with a web contents that is not a tab (or none): the handler does not
prevent the default, so nothing can put a sheet in front of the person on their behalf. A proxy's challenge from such web contents
is given an answer the person already gave, and raises no sheet; one from the hidden page of an integration's host, whichever
integration it is, counts as Orivon's own request, since a tab waits for what it reads.

**A proxy's challenge is everybody's.** Whoever meets a proxy waits for one question about it, whose answer is then given to each: a page
of any session, the verifier host's requests (a `login` event with no web contents), the hidden page of an integration's host, main's own (`net.request`'s `login`, through
[`../route/lookup-session.ts`](../route/lookup-session.ts)) and a local node's. The sheet goes over a tab that waits
([`../verifier/waiting-pages.ts`](../verifier/waiting-pages.ts)) and stays through that tab's reloads (`staysOnNavigation`), since the
question is not the page's. A sheet that goes with its tab is no answer and moves on; one the person closes is not raised again until
they open a page. An answer is given to nobody before `proxy-trial.ts` has the proxy's word on it, has waited ten seconds, or could not ask: handed to all
who wait, a typing error would be sent as often as requests wait. Why each part is so: [`ADR-0128`](../../../docs/decisions/ADR-0128-a-proxy-that-asks-for-a-sign-in-is-answered-once-by-the-person-and-the-answer-goes-to-that-proxy-alone.md) and security-model T95. **Never log a proxy's host,
realm, username or password here.**

**The bar names the address a sign-in waits for only where the page on screen did not choose it.** That page goes on
running while the sheet is up, so `handleLogin` shows the pending address for the page's own origin or for the host of
the address the browser itself started the navigation with (typed, a bookmark). A page that sends the tab to another
site's sign-in keeps its own address in the bar; the sheet names the server either way.

**The sheet names the server from `authInfo`, never from the page.** A subresource or an iframe asking is flagged in
main by comparing its host and port with the tab's page, and a saved password is never offered to it. After a
cancel, the same server and realm is answered with a cancel for the rest of that page load, and a page load gets
three sheets at most, so a page cannot keep the person answering. A page load is the tab's main-frame navigation
count (`tab-load.ts`), so a reload asks again. When the tab commits another page, every server's question still
waiting for it is withdrawn, so no sheet is drawn over a page that did not ask; a proxy's stays.

**A saved password never reaches the page.** The sheet is told the username of a saved login; when the person
submits that username with the password box empty, main reads the password from the vault. "Remember this password"
saves only once the page has stopped loading without the server asking again, because a wrong answer is asked
again before the page finishes.

**The certificate is read in the one verify proc.** Electron keeps one verify proc per session and
`verifier/verifier-subsystem.ts` already owns it; it calls `noteCertificate` before answering and never changes its
verdict. The cache holds public data for at most 200 hosts. The viewer answers only for the active tab's host, read
in main, and only for an `https:` page. Chromium does not call the proc again for a host whose verification it still
holds, so a host the cache dropped cannot be read again by reloading until Chromium verifies it afresh.

**A chooser choice waits.** The sheet opens on a press of the page's own, so main takes no `choose` until `CHOOSE_GUARD_MS` after
the page reported it drawn and after the last key (a key pressed once that has held restarts nothing), and the page
holds its rows and button back as long. Cancel is taken at once.

**A chooser answers with an id main offered.** The page returns the id of a row; the store refuses any other, and
every way the sheet can end but a choice answers the question with null.
