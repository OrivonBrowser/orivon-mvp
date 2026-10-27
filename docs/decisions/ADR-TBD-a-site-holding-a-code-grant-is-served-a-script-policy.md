# ADR-TBD: A site that holds a code grant is served a script policy with no inline script

- **Status:** proposed
- **Date:** 2026-10-27
- **Type:** security
- **Decided by:** AI recommendation, provisional: the owner decides whether stopping a site's inline scripts and `blob:` workers is an acceptable trade for closing the extension route

## Decision

A site that holds any code grant now (this-time or remembered) and no app grant is served one more policy beside its
own: `script-src` with the document, any http(s) host, `unsafe-eval` and `wasm-unsafe-eval`, and no inline script and
no `blob:`. What that stops: inline scripts, inline event handlers and `javascript:` addresses, and `blob:` and
`data:` workers (a worker's script policy falls back to `script-src`). Nothing else is restricted. A site with an app grant keeps the full app policy it already had.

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

## Reasoning

The script directive is the whole of what the filter needs, and it is the smallest policy that closes the inline route.
The check is made on every document and worker response, so it must keep no state for a site that holds nothing and
must find a grant stored on disk at the first load after a restart; `hasGrantsSync` does both.

## Consequences

- The site's own inline scripts and handlers, and its `blob:` and `data:` workers, stop running from the load after the
  person first lets it use a standard. A site that builds a worker from a `blob:` must serve the worker as a file.
- An extension can still add a `<script src>` from a host the policy allows, which the filter counts as page code.
- Inline extension code on a document of the site loaded before its first code grant can open that first question, and
  until the document reloads it gets, with no question, whatever the site was granted. The first question names the
  asking site and the extensions that reach it.

## Reversibility

- **Cost to reverse:** cheap. The policy is one constant and one branch of one handler.
- **What would make us revisit:** a filter that tells an extension's script from the page's by something other than its
  address, or a site author unable to avoid inline scripts.
