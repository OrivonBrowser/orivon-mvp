# ADR-TBD: A site that holds a code grant is served a script policy with no inline script

- **Status:** superseded by [`ADR-TBD`](ADR-TBD-a-site-holding-a-code-grant-keeps-its-inline-scripts.md): the policy keeps inline script, and the caller filter refuses a frame named after the document.
- **Date:** 2026-10-27
- **Type:** security
- **Decided by:** the owner, who chose a policy that stops inline script and keeps `blob:` and `data:` workers over one that stops workers too, and over none

## Decision

A site that holds any code grant now (this-time or remembered) and no app grant is served one more policy beside its
own: `script-src` with the document, any http(s) host, `unsafe-eval` and `wasm-unsafe-eval`, and no inline script and
no `blob:`, plus a `worker-src` with the same sources and `blob:` and `data:`. What that stops: inline scripts, inline
event handlers and `javascript:` addresses. Workers keep running, a `blob:` or `data:` one too. Nothing else is
restricted. A site with an app grant keeps the full app policy it already had.

## Context

The caller filter of `orivon.use` refuses an extension's script only together with a page policy that has no
`unsafe-inline`: an extension's isolated content script can write an inline `<script>` into the page, and the filter
counts what that script runs as the page's own code. That policy was served only to a site with an app grant, so a
site holding only a code grant would have let an extension open questions as the page.

## Alternatives considered

- **Serve the full app policy.** Rejected: it sets `default-src 'self'` and a `connect-src` of the site's own address
  and local schemes, so an ordinary site that holds a code grant would lose its CDN scripts, its API calls and its
  images.
- **Tighten the caller filter to the page's own origin.** Rejected: a library loaded from a CDN is the page's code, and
  a page can proxy around a same-origin check.
- **Serve the policy to every site.** Rejected: it breaks every site that relies on an inline script, to protect a
  call most never make.
- **Stop `blob:` and `data:` workers too, by leaving out `worker-src`** (a worker's policy then falls back to
  `script-src`). Rejected: an extension's content script can start such a worker, but the worker is handed no
  `orivon` (see Reasoning), so stopping it closes no route to a handle, and it would break a site that builds a
  worker from a `blob:` for nothing the filter needs.

## Reasoning

The script directive is the whole of what the filter needs, and it is the smallest policy that closes the inline route.
The check is made on every document and worker response, so it must keep no state for a site that holds nothing and
must find a grant stored on disk at the first load after a restart; `hasGrantsSync` does both.
The worker directive is there only to keep a `blob:` or `data:` worker working, which a bare `script-src` would stop. A
second policy header is enforced beside the site's own, so a worker must pass both and the site's own policy still
decides what it admits.

**Who starts a worker.** Page code is not the only code that can: an extension's isolated content script constructs a
`Worker` on the page's origin, and the `worker-src` above admits it. Measured on Electron 44 (a fixture extension's
content script, `test/integrations/e2e-use-extension-worker.test.ts`): a `blob:` worker and a `data:` worker it started
both ran, on a document of a site that held nothing and on the next document of a site that held a code grant. Neither
was handed anything: no `orivon`, no global named for it, so no `orivon.use` and no question. The `blob:` worker ran in
the site's origin and its first stack frame reads `blob:http://...`, which the caller filter counts as page code by its
address; the `data:` worker ran in an opaque origin and its frame reads `data:`. What keeps the `blob:` worker from a
handle is therefore not its address but that `orivon` is not in its scope. `window.orivon` is installed by the preload
in the page's main world and nothing installs it in a worker's scope; a worker gets `orivon` only through a port that the page's own
code serves it (`serveOrivon`, which answers `orivon.use` among its calls), and a content script cannot reach a port the
page holds. The same spec shows the page's own `blob:` worker, on the same document, handed its handle. A change that
put `orivon` in every worker of a document would reopen the route, and that spec fails it.

## Consequences

- The site's own inline scripts, inline handlers and `javascript:` addresses stop running from the load after the person
  first lets it use a standard. Its workers, a `blob:` or `data:` one included, keep running.
- An extension can still add a `<script src>` from a host the policy allows, which the filter counts as page code.
- An extension's content script can start a `blob:` or `data:` worker on the site's origin. The worker is handed no
  `orivon` and no handle: a worker has `orivon` only over a port the site's own code serves it.
- Inline extension code on a document of the site loaded before its first code grant can open that first question, and
  until the document reloads it gets, with no question, whatever the site was granted. The first question names the
  asking site and the extensions that reach it.

## Reversibility

- **Cost to reverse:** cheap. The policy is one constant and one branch of one handler.
- **What would make us revisit:** a filter that tells an extension's script from the page's by something other than its
  address, a site author unable to avoid inline scripts, or a way to hand `orivon` to a worker without a port the page
  serves.
