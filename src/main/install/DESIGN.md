# `src/main/install/`: design

**A local page's manifest is read again at every load, and only what it adds is asked about.** `grant-without-install.ts` serves pages on a loopback
origin: its grants last the session and its manifest comes from the sender frame's own origin, past the HTTP cache, since the developer edits it
while the browser runs. What was granted stays. What the manifest asks beyond it, a new permission or more of a held one, is asked about at that load.
A no keeps the earlier grant and holds until that permission is declared differently (`LocalAnswers`). A page allowed more loads again, since its policy
was made from the grants of its load.

A limit no pattern shows (curves, quota, socket count) keeps its earlier value in the registered manifest until the yes, because the broker reads it
from there. It is one limit for every permission that uses it, so it rises only when each one held is allowed more in the same answer; a held
permission the manifest no longer names cannot be, and keeps it.

**[`update-cover.ts`](update-cover.ts): a taken update is visible from the yes to the new page.** The cover goes up when the person has answered (after the
Trust & Force confirmation for an unverified offer, after the Yes of a verified one or the key's Update), before the new root is fetched, which over IPFS
can take many seconds. It ends in exactly one of two ways, whichever is called first: the install reloads every tab of the origin from the network
(`reloadIgnoringCache`), a covered one keeping its words until the new document's own `dom-ready` after a commit, so the protocol's loading screen for the
reload (held off by the claim, `../loading-screen/claim.ts`) never replaces them; or any other outcome (a refusal, a failed fetch, an offer that moved,
a throw) takes the words away at once, reloads nothing, and `deps.prompts.failed` explains. A tab opened during the update is not covered and is
reloaded the same way; a tab that navigated to another site loses its cover and is left alone; a destroyed tab is skipped.

**[`first-visit.ts`](first-visit.ts) is the order of a first visit, and [`app-install.ts`](app-install.ts) is every visit after it
(`ADR-0076`, on `ADR-0075`).** An origin Orivon has never held (no registration, pin or saved version, and not refused) loads at once as an ordinary
website while it is asked about as soon as its manifest is read, and the app is cached beside the question (`first-visit-keeper.ts`: every file
downloaded and judged against the tree its site declares, nothing granted or pinned before the answer), once the first page has finished loading, at Allow if that comes first, and at the latest after `FIRST_PAGE_HOLD_MS`, so the page's own files are not queued behind the app's. On Grant all, or Close with some switches on, it is served, registered, granted what was switched on and the
tab loads the address again as the app (`letIn`), the staged files are pinned (or, when the caching has not finished, the pin follows the live serving), and Close with every
switch off or a pressed Escape drops what was cached (an Escape keeps it for the run: `askAgain` lets it go, and forgets the dismissal and the refusal, for the key popup's Review permissions). The loader's `readManifest`, `readDeclaration` and `serveLive` are the reads and the serving, `fetchForInstall` and
`installFetched` the caching and the pin. Bad data from anywhere (a served file, the caching) takes the origin away whole through one function, once: before
the answer it stops the page and withdraws the question, after it the grants, the registration and the version floor go too (`Broker.forgetOrigin`); the tabs
are covered (`../app-setup/block-tabs.ts`) and the storage is kept. While the pin is made the origin reads as `settling` and holds its queue, so a page's own hint installs nothing beside it. What was allowed is kept (`rememberConsent`) until the pin lands: `resume` serves it again in the start's tail (`afterWindow`), checked, and a name or site that has moved is followed to its current version (`first-visit-keeper.ts`'s `fresh` and `switchTo`), never blocked.
`installFromHint` keeps the update, re-consent and rollback paths of an app Orivon already holds. A first visit that began from a page's hint
(`hint-host.ts`, the `https` apps) runs after the page has loaded, the same way: the page keeps running as the website it is, and Grant all loads the address
again as the app. A verifier-served origin's visit starts from its first request, in [`../app-setup/`](../app-setup/README.md). A refused origin (`visitKind` `declined`, the record in
`declined-apps.ts`, written by a Close with every switch off only, and forgotten by Ask again, by resetting all site settings and by clearing all history) is ignored by the hint listener. Nothing is granted before the answer is yes
(`../consent/install-consent-ask.ts`); `revoke-all-grants.ts` takes back what an earlier version left to a blocked origin.

**[`app-install-subsystem.ts`](app-install-subsystem.ts) is the one wiring of
`installFromHint`.** Two call sites building their own deps could drift, one forgetting
`consent`, and every app would silently install with nothing granted.

**[`grant-without-install.ts`](grant-without-install.ts): a loopback origin is asked, not
refused,** so a local server gets the prompt a published app shows (`d-0118`). Its header lists
the bounds, and [`local-manifest-note.ts`](local-manifest-note.ts) tells `orivon://report` of a refusal. [`DESIGN.md`](DESIGN.md) says how an edited manifest is asked about.

**[`granted-origin-csp.ts`](granted-origin-csp.ts): such an origin gets the installed CSP**
(`d-0050`): a port that works on its own server and breaks once installed was never
tested against what it ships into. It is appended to the server's own policy, on documents and
on a worker's own script (a `script` response, provisionally, as the filter's own doc says); the
isolation headers stay on documents, since COOP/COEP on the wrong response can break a working
page. A hot-reload WebSocket on the page's own host and port passes `connect-src 'self'` (measured in
Electron 44); one on another port is refused (A241).

**[`granted-origin-csp.ts`](granted-origin-csp.ts): one handler for every such origin, not one
registration per grant.** `defaultSessionGrantedOriginCsp` decides the document's origin from the
response itself (`documentOriginOf`) and checks that origin's live grant and cache-served status
fresh on every response, so a grant, a revoke or an origin starting to be served from the pinned
cache all reach the very next load with nothing to re-register.
[`app-install-subsystem.ts`](app-install-subsystem.ts) registers it once, at startup, on
[`../sessions/web-request-owner.ts`](../sessions/web-request-owner.ts)'s default-session owner,
last among that session's `onHeadersReceived` handlers so Orivon's own policy is applied after
anything else. A cache-served origin's network-delivered document, committed in the default session
before its tab moves to the app's partition, gets this policy too; its pinned copy, served through
`protocol.handle`, never reaches this handler and carries its CSP from `csp.ts` (A110). An app that runs in the default
session is served through the verifier (`../shell/app-session.ts`), so its pinned copy reaches this handler as well and
carries the policy twice, which the browser enforces together.

**A site that holds only a code grant is served no policy of its own.** The handler never reads code grants: a document or
worker script of a site with no app grant is returned as the server sent it, whatever the site was let use through `orivon.use`.
Its inline scripts, inline handlers and `blob:` scripts run as they do on any site, and so do the ones an extension with access to the
site puts into the page, which the caller filter of `orivon.use` counts as the page's own code
(`docs/architecture/security-model.md` T52, `ADR-0251-a-site-that-holds-a-code-grant-is-served-no-script-policy`).
