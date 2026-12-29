# ADR-0251: A site that holds a code grant is served no script policy of its own

- **Status:** accepted
- **Date:** 2026-12-02
- **Type:** security
- **Decided by:** the owner, who chose "All inline, like Brave" over refusing inline handlers and over a caller filter that drops frames named after the document

## Decision

A site that holds only a code grant is served exactly what it serves itself: no policy is added to its documents or its worker scripts,
so its inline scripts, inline handlers, `javascript:` addresses and `blob:` and `data:` scripts and workers run as they do on any site. The
policy `CODE_GRANT_SCRIPT_CSP` and the branch of the response handler that served it are gone. The caller filter of `orivon.use` is
unchanged: a call is refused when its stack carries an extension's own address, and counted as the page's when it passes through a script
the page loaded from an address, an inline script of the document included. A site with an app grant keeps the full app policy
(`ADR-0045`), unchanged.

The owner's words: "Everything inline runs on connected sites, and nothing is refused for being inline. This is the most compatible. An
extension with access to a connected site can then call the wallet and window.orivon as that site with no effort, as it already can
before the first connection."

## Context

A dApp that was connected to the wallet loaded blank when it was reloaded (`app.ens.domains`, `callthis.link`). Connecting creates code
grants for the site, and the next document of a site that holds a code grant was served a script policy with no inline script
(`ADR-0154-a-site-holding-a-code-grant-is-served-a-script-policy`). A server-rendered dApp starts from an inline script, so its client threw
before it asked the wallet anything and drew nothing; the same site with nothing connected drew.

That policy was there so that an extension's isolated content script could not run inline code the filter would count as the page's.
Measured on Electron 44 that route is narrower than assumed: a content script's own inline `<script>`, and one with a `blob:` or a `data:`
source, did not run in the page's world, and a `javascript:` address it sets did not run either. What it can do is set an inline handler
attribute and click it, and V8 names that code after the document, so the filter counts it as the page's.

A change to the filter that dropped every frame named after the document was built and reviewed first. The review found it protects
little: code still reaches the filter through a frame of a file the page loaded (a callback, a getter, a chunk array's `push`, an `await`
frame), through inline code of another document of the same origin (an iframe, a popup) and through an address the page moved to and back
from with `history.replaceState`. It also refuses every inline-only wallet caller on every site, on a first visit too: a single-file dApp, an
`ethereum.on` listener written inline.

## Alternatives considered

- **Keep the policy.** Rejected: server-rendered dApps load blank after a reload while connected, and the policy's own record names a
  site author unable to avoid inline scripts as a reason to revisit it.
- **Inline scripts yes, inline handlers no (`script-src-attr 'none'`).** Rejected for compatibility: a site's own `onclick` attributes and
  the CSS `onload` loaders would stop, and the route it shuts is one an extension has before the first connection anyway.
- **Drop the frames named after the document in the caller filter.** Rejected: the three routes above stay open, and single-file dApps
  and inline `ethereum.on` break on every site.
- **Keep `blob:` and `data:` scripts shut and let inline run.** Rejected: with the extension route accepted the restriction protects
  nothing, and it still stops the sites that build a script from a `blob:`.

## Reasoning

The policy's only job was to close the route by which an extension's code becomes the page's. A site that holds nothing was never served it,
so the route was open on every first visit, and it closed only after the person had connected, the moment a site is worth most to an
extension. A rule that holds for part of a site's life and costs every server-rendered dApp its reload is the wrong trade: the person
decides, when installing an extension, what it may reach, and every grant prompt names the extensions that reach the site. The filter
keeps the part that stops code carrying an extension's own address: a main-world content script, `chrome.scripting`, a web-accessible script.

## Consequences

- A site that holds a code grant runs everything it serves itself, from the first load after the person lets it use a standard.
- An extension with host access to a site can run code in the page's world that the filter counts as the page's, and with it use what the
  site was granted, on any site except an app (`docs/architecture/security-model.md` T52). The first question names the asking site and
  the extensions that reach it.
- A worker an extension starts on a site's origin is still handed no `orivon` (`test/integrations/e2e-use-extension-worker.test.ts`).
- A response for a site with no app grant is returned untouched, and the handler no longer reads the code grants.
- `ADR-0154-a-site-holding-a-code-grant-is-served-a-script-policy` is superseded.

## Reversibility

- **Cost to reverse:** cheap. One constant and one branch of one handler.
- **What would make us revisit:** a way to tell an extension's inline code from the page's by something other than its address, or an
  engine that stops a content script from running code under the document's own address.
