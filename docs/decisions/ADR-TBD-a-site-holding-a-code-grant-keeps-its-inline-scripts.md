# ADR-TBD: A site that holds a code grant keeps its inline scripts, and a frame named after the document is never page code

- **Status:** proposed
- **Date:** 2026-12-02
- **Type:** security
- **Decided by:** AI recommendation, awaiting the owner: it changes a policy the owner chose in `ADR-TBD-a-site-holding-a-code-grant-is-served-a-script-policy`, on the trigger that ADR names

## Decision

The script policy a site that holds only a code grant is served (`CODE_GRANT_SCRIPT_CSP`) no longer stops inline script:
`script-src` is the document, any http(s) host, `unsafe-eval`, `wasm-unsafe-eval` and `unsafe-inline`, with no `blob:` and no
`data:`, and `worker-src` is unchanged. The caller filter of `orivon.use` drops, before it looks for a script the page loaded, any
frame whose name is the address of the document that holds the code (the address it was opened at and the one it has now, each
with and without its fragment). A call whose stack then holds no page frame is refused as it always was. A document that is itself
a local file keeps its own inline scripts as its own. A site with an app grant keeps the full app policy it already had, with no
inline script.

## Context

A dApp that is connected to the wallet loaded blank when it was reloaded (`app.ens.domains`, `callthis.link`). Connecting a wallet
creates code grants for the site, and the next document of a site that holds a code grant was served a policy with no inline
script. A server-rendered dApp starts from an inline script (a framework's hydration state is one), so its client threw at once
and drew nothing; the same site with no wallet connected drew. Measured on the live ENS app: the page's client threw
`Cannot set properties of undefined` about 1.3 s after each connected reload, before the wallet had been asked anything, with three
inline-script violations of the policy in the console, and none of those on the reloads with nothing connected.

The policy was there because an extension's isolated content script was thought able to run an inline script the filter would
count as the page's. Measured on Electron 44, that is not what an extension can do: its inline `<script>`, and one with a `blob:`
or a `data:` source, never run in the page's world, and a `javascript:` address it sets does not run either. What it can do is set an
inline handler attribute and click it, and V8 names that code after the document the handler is in, the address it was opened at
including its fragment; an inline `<script>` the parser read is named after the same address without its fragment. The filter
counted both as a script the page loaded, so the handler ran as the page. That is the route the policy shut by stopping every inline
script and handler, at the price of every server-rendered dApp.

## Alternatives considered

- **Keep the policy and tell sites to avoid inline scripts.** Rejected: the owner's own ADR names "a site author unable to avoid inline
  scripts" as a reason to revisit, and the sites that fail are the ones people use (the ENS app).
- **Serve the policy only while an extension can reach the document** (no extension, no policy). Rejected: it leaves the filter as
  the only guard on the many installs that have an extension, and the same site would then draw or not by what the person has installed.
- **Remove the policy altogether.** Rejected: a `blob:` or `data:` script an extension made from its own bytes would carry an address
  the filter counts as the page's. None runs in the engine measured, which is a fact about one engine and one version, and the
  policy keeps the route shut at no cost to a site that does not use it.
- **`script-src-attr 'none'`, which stops inline handlers only.** Rejected: a site's own `onclick` attributes are the same code,
  and the filter closes the route without breaking them.

## Reasoning

The route the old policy shut is closed where the decision is made: a frame named after the document holds no file the page loaded,
so code that only such a frame can have run is not the page's, and a stack with no page frame is refused. What a site loses by this
is a call to `orivon` from an inline script alone, with no loaded file in the stack; an app's pages never had inline script, and a dApp
calls `window.ethereum` through its library, a file. The address of the document is read again at each call, because a page moves it
with `history.pushState` and a handler runs under the address the document was opened at; both are dropped.
`blob:` and `data:` stay shut for a site that holds a code grant: they cost a site little and they were the other address the filter
would have counted.

## Consequences

- A site that holds a code grant keeps its own inline scripts, handlers and `javascript:` addresses. Its own `blob:` and `data:` scripts
  stop running from the load after the person first lets it use a standard.
- A call to `orivon` made from an inline script or inline handler alone is refused. The same call through any file the page loaded, a
  library or a bundle, is not.
- An extension can still add a `<script src>` from a host the policy allows, which the filter counts as page code.
- A script an extension adds with `<script src>` on a document loaded before the site's first code grant can open that first
  question, as before; an inline route into that document is now refused as well.
- The unit tests of the filter name a frame by the document's address, the one it was opened at and the one it has moved to, the file
  document and the loaded-file stack; the e2e spec of the policy proves the handler route refused with no question, and the one of a
  reload proves a connected dApp draws.

## Reversibility

- **Cost to reverse:** cheap. One constant and the frame names the filter drops.
- **What would make us revisit:** an engine whose extension content scripts run an inline script in the page's world under a name the
  filter does not drop, or a way to run an extension's code under an address that is not the document's.
