# ADR-0178: A site's own integration runs for that site alone, while one of its pages is open, in a private window too

- **Status:** accepted
- **Date:** 2026-10-29
- **Type:** architecture
- **Decided by:** owner for private windows (a site may run its own integration there); AI recommendation for the scoping, the lifetime and the forgetting, which follow from the settled defaults named below
- **Builds on:** [ADR-0159](ADR-0159-integration-hosting-and-reach-classes.md) (one sealed host and session for each declaration), [ADR-0171](ADR-0171-background-execution-and-integration-lifetime.md) (a host's lifetime), [ADR-0144](ADR-0144-sites-reach-integrations-through-standard-codes.md) (a site reaches an integration through a code)

## Decision

An integration a Web3site declares with `onTheFly` is the site's own copy: it answers that site, and nobody else, for as long as
one of the site's pages is open.

- **Eligible only when the browser has nobody for the code.** After the person allows a site a code, if no provider of the browser
  answers it, the missing-provider sheet lists the site's own integration first and selected ("Use the site's own <name>", with
  "runs only inside <site>" and the site's Web3 Score), above the catalogue and Explore. "No provider" is read per code and per key
  and counts a row in any health state: a browser-wide provider driven to failing never hands its code to the site's copy, and a row
  the person turned off does not count.
- **Choosing it remembers one thing: (origin, declaration id, declaration hash).** It is not a row of the registry and not an
  install. The declaration is read again from the site's verified tree at each start of the host and must hash to the remembered
  hash; a site that changes its declaration is checked again and chosen again, never run unasked. Every start runs the same checks
  an install runs (`checkDeclaration`: reach class, governance, the kill switch, cycles) and none of the install-only refusals.
- **Scoped to its callers by principal.** The site's own calls and the calls of its own on-the-fly integrations are answered; an
  installed integration of the same origin, a nested call an installed integration makes for the site, and the browser's own
  internal calls are not. The scope is read where the router asks for providers, so a site that has no choice is told what a
  browser with no such provider tells it: the same refusal, the same sheet, at the same time, whether another site's integration
  is running or not.
- **A host of its own for each declaration, in memory.** The host is the one sealed host of ADR-0159 (integration hosting), served
  from the verified tree the site's page loaded and not from the bundles of installed integrations. Its session has no `persist:`
  prefix, in normal and private windows alike, and is cleared each time the host ends, so nothing a site stores in its own copy
  outlives the pages that ran it. A call from a page that loaded other files than the host runs from is answered as if the
  integration were not there, until the host ends with the last page.
- **It lives with the site's pages.** The host starts on a call, or when the person presses Continue on the sheet (so the page's next
  call finds it starting or ready, not paying the whole start inside its deadline), only while the site has a page open, is checked
  again when it is up, and ends when the shared page count of the origin reaches zero. A reload passes through zero and the host starts again. The code
  grants the site's copy was given this time end with it.
- **Private windows offer it too.** The sheet, the host and the scoping are the same. The remembered choice lives in memory and ends
  with the window; nothing about it reaches the profile. The install candidates stay absent in a private window, and "Add to
  browser" reads "Not available in a private window".
- **Forgetting.** Delete of a site forgets its choice, ends its host and clears its session and the files it ran from, and names the
  step in the list of what failed. Clear data forgets the choices of every site when "Site settings and permissions" is chosen, and
  ends the hosts and clears their sessions when "Cookies and site data" is chosen. The choice is kept in a file of its own
  (`integrations/on-the-fly.json`), never in `settings.json`, which a private window copies.
- **Site info says so.** The site's "Brings its own" list names the integration, its code and "runs only on this site".

## Context

Spec 5.2 and 8.4 give a site the right to carry a node, a resolver or a feed that only it uses, with no install question and no
change to the browser's providers. The first reading of that, a scoped row in the registry, would have made every site's presence
visible to every other (a granted `use` returns a handle instead of null while the first site is open) and would have left a
remembered list of visited sites in a file private windows copy. A host in the site's own partition would have kept an identifier
the person had cleared.

## Alternatives considered

- **An install with a "this site only" scope.** Rejected: the install question is the person's decision to change the browser, and
  a site's own feed does not change it. The registry would also list the integration on the Integrations page, where it is not
  managed.
- **A persistent session for the host.** Rejected: nothing asked for the site's copy to remember across visits, and a persistent
  store must also follow every path that clears storage (the route switch, Clear data, Delete). Memory ends when the host does.
- **Scoping by origin prefix or by the on-behalf-of chain.** Rejected: an installed integration of the same origin, or its nested
  call for the site, would then reach the site's copy, and the other way round. The principal is the unit of grants.
- **Keeping the choice in `settings.json`.** Rejected: a private window starts from a copy of that file.

## Reasoning

Each rule is a consequence of an existing one: the principal decides what a caller may reach (broker), the declaration decides what
a host is (hosting), the last page decides when a site's children end (ADR-0046), and what a private window may write is nothing
(private windows). The scoped provider is a view of a choice, derived when the router asks, so there is no table to keep level
with the pages.

## Consequences

- Another site cannot tell whether a site's own integration is running. A test pins the answer and its shape for both cases.
- A site's own integration answers only codes with no browser-wide provider; installing a provider for the code ends the site's copy.
- A site's own integration answers only a code the browser describes. A code only the site defines (its own `standard` entry) has no
  definition until that entry is added to the browser, which is an install; the integration is not offered or run for it before.
- A choice the person forgot in Clear data does not revoke the site's grant for the code: the site is asked again after the use is
  switched off and on in site info. This follows from how a code grant is kept, not from this decision.
- The files a site's copy runs from are fetched into a store apart from the installed integrations' bundles and removed at each
  start and quit.

## Reversibility

- **Cost to reverse:** moderate. The remembered file and the scoped provider are read in few places; the hosting key is shared with
  installed integrations.
- **What would make us revisit:** a site's own integration that has to keep state between visits, which would need a stored session
  and a place in Delete and Clear data for it.
