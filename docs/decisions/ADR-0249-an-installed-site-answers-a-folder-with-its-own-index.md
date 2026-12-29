# ADR-0249: An installed site answers a folder with its own index.html

- **Status:** proposed
- **Date:** 2026-11-26
- **Type:** architecture
- **Decided by:** AI recommendation accepted by default
- **Builds on:** [ADR-0007](ADR-0007-cached-bundles-served-at-their-own-origin.md) (a request whose path is not pinned is denied, not fetched), [ADR-0011](ADR-0011-manifests-declare-their-own-asset-list.md) (the manifest declares the files, and the loader never adds to the list)

## Decision

A site served from its pinned copy answers a request for a folder with the `index.html` the bundle pins in that folder,
and with nothing else: `/about/` answers with `/about/index.html`, and `/about` is redirected to `/about/` (a 302, the
query kept) so the page's relative URLs resolve against its own folder. The rule is applied to every kind of request, not
to navigations only, and it is tried after the exact pinned path and the retained files of an earlier pin and before the
history fallback, so a single-page site that pins no such file behaves as before. The handler that serves a site between
the person's answer and its pin follows the same rule over the files its manifest lists. The root is still the
manifest's entry, and its redirect to an entry in a subfolder keeps the query, as a folder's redirect does. The one
index document the installed copy knows is `index.html`: a folder that pins another document answers for nothing here.

## Context

A site visited for the first time over IPFS is served by the verifier, which answers `/` and every folder with that
folder's `index.html` and sends a folder's address without its closing slash to the slash form. A site read from Swarm is
answered a folder with the index document its manifest names, whatever it is called, and only an `index.html` gets the
slash redirect (`src/protocols/swarm/gatherer.ts`, `src/protocols/verifier-host/serve/server.ts`). Once a site is
installed, `resolveRequestPath` knew only the root (the manifest's entry), an exact pinned path, and, for a navigation to
a path whose last segment has no dot, the entry again. So `/about/` showed `about/index.html` on the first visit and the
entry after the install, and a multi-page site (a static export of Next, Astro or Gatsby, or folders written by hand)
opened the wrong page once installed.

## Alternatives considered

- **Clean addresses: `/about` answered by `about.html`.** Rejected: the first visit does not do it, so the installed copy
  must not either, or the two would differ again in the other direction and a site written for one would break on the
  other. If clean addresses are wanted, they come to both paths in one decision.
- **The folder rule for navigations only, as the history fallback is.** Rejected: the verifier does not tell the kinds
  of request apart for a folder, and the rule gives a subresource request nothing that a request for the file's own path
  does not already give.
- **`/about` answered with `about/index.html` and no redirect.** Rejected: the page's relative URLs would resolve
  against `/`, so its scripts and styles would be asked for at the wrong path. This is why the verifier redirects.
- **A listing of a folder that pins no `index.html`, as the verifier makes on a first visit.** Rejected: a pinned copy
  answers with files the bundle pins and makes no page of its own, and nothing about running a site needs one.

## Reasoning

The rule changes which pinned file answers a path and never admits an unpinned byte. Every file it can answer is
already reachable by its exact path, the file's path is made from the request as written and checked by
`canonicalAssetPath` (a dot segment, encoded or not, and an empty segment name no folder), and only a path in the
pinned set answers, so ADR-0007's fail-closed rule holds as it was. The files of an earlier pin that a process
retains never make a folder answer. Mirroring what a first visit does for a folder whose index document is
`index.html`, rather than designing the installed copy's rule apart, keeps one site from showing two pages for one
address.

## Consequences

- A navigation to a folder whose `index.html` the site pins is no longer answered with the entry: a single-page site that
  pins a folder's `index.html` and routes that folder on the client now gets the file, as it did on its first visit.
- A site whose index document has another name keeps what it had: a Swarm site that names `home.html` is answered that
  document for a folder on a first visit, and once installed `/about/` gets the entry for a navigation and nothing for
  any other request, since the installed copy knows only `index.html`.
- A visit to `/` of a site whose entry is in a subfolder keeps its query across the redirect (`/?ref=x` reaches the
  entry as `?ref=x`), as a folder's redirect does.
- A `fetch` of a folder's address without the slash is redirected where it was refused; the status of a `fetch` that
  followed a redirect reads 302 (Electron's behaviour for every redirect the loader issues).
- A page of a folder is answered only if the manifest lists it (ADR-0011): a multi-page site lists every folder's
  `index.html` among its `assets`, and one it does not list is not pinned.
- A folder that pins files and no `index.html` has no listing: a navigation to it gets the entry, as any route does.
- The redirect is a 302, as the root's is, where the verifier sends a 301 it asks the browser to revalidate; a later
  version that drops a folder is never answered from a remembered redirect.

## Reversibility

- **Cost to reverse:** moderate: one function and its callers, but sites come to rely on the addresses, and removing the
  rule changes which page an address shows, for every installed site that pins a folder's `index.html`.
- **What would make us revisit:** a decision to give the first visit and the installed copy clean addresses together, or
  one that they should differ on purpose.
