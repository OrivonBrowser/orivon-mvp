# ADR-0170: An extension's site-access list is enforced by narrowing the manifest it loads

- **Status:** accepted
- **Date:** 2026-10-29
- **Type:** product / security
- **Decided by:** AI recommendation accepted by default (the settled call: a site-access list is enforced, not only shown)
- **Builds on:** [ADR-0097](ADR-0097-an-extension-the-person-allows-in-private-windows-runs-there-as-a-copy.md) (the profile's per-extension choices) and the effective manifest (the second stage of `effective-manifest.ts`)

## Decision

The details page of an extension has a **Site access** card with two choices, **All sites** and **Only these sites**, and for
the second a list the person edits (a name such as `example.com`, or `*.example.com` for the site and its subdomains).
The choice and the list are kept in the profile's per-extension choices, and the extension loads a manifest narrowed to
them:

- **All sites** leaves the manifest as installed (and as the person's optional grants left it).
- **Only these sites** keeps, of each pattern in `host_permissions` (MV3), of the host patterns in `permissions` (MV2) and
  of each content script's `matches`, the part a listed site covers. A content script no listed site covers is dropped.
  `exclude_matches` and the other keys stay, so a script still skips what it excluded. An empty list leaves the extension
  with no site, and the card says so.
- **A limit only narrows.** A listed site is one http or https host (or a host and its subdomains, or a path under it).
  `*`, `<all_urls>`, a port, an address that is not a host name and any other scheme are refused when the person adds
  them, and a stored entry that is none of those is dropped when the limit is read, so an edited file cannot widen it.
- **The host-access answers follow at once.** A rule at the head of the host-access rules answers no for a URL outside
  the list before the narrowed manifest has loaded, and over an origin the person granted earlier, so `chrome.cookies`,
  `chrome.tabs`, webRequest events and the page's own checks agree with the list from the moment it is saved.
- **Changing it reloads the extension** (the same reload a granted or taken-back permission uses), and the page says so.
  The page asks main with one request, `setSiteAccess`, that carries the mode and the whole list, so one reload covers both.
- **"When you click" is not offered.** It would grant the clicked tab's site for the session, which needs an activeTab
  grant the vendored extension library does not have: `scripting.executeScript` with only `activeTab` is refused before
  and after a toolbar click (the compatibility matrix, Table 7c). The control lists the choices main sends, so the
  option appears the day main offers it. A stored `click` limits like the list, never like all sites.

## Context

An extension that declares all sites (uBlock Origin, a wallet's content script) runs on every page. A person who wants
one of them on two sites only had no way to say so: the details page showed the access in words and nothing changed it.
Chrome's own picker (on click, on specific sites, on all sites) is the model.

## Alternatives considered

- **Withhold host permissions at runtime and keep the manifest.** Rejected: the library reads the manifest it loaded; it
  has no per-extension withheld set, so every API and every content-script match would need its own check. Narrowing
  the manifest is one place and every consumer (content scripts, `host_permissions` checks, request rules) already reads it.
- **Offer "When you click" with a reload on every click.** Rejected: a reload on click closes the extension's open pages
  and loses its worker state, and the grant would outlive the click, which is not what the choice means.
- **Intersect `optional_host_permissions` too.** Rejected: an extension asking for an origin outside the list would then
  get "not declared", which is the wrong answer. It asks, the person can allow it, and the list still holds.
- **Accept ports in a listed site.** Rejected: the match-pattern matcher the host-access checks use compares the host
  name without its port, so a pattern with a port would match nothing there while the library matched it for content
  scripts.

## Reasoning

The effective manifest already exists to apply the person's choices to what an extension loads, and its second stage was
reserved for this. Cutting the patterns is pure and testable as a table, and everything downstream keeps reading one
manifest. The intersection of two match patterns is a single pattern in every case a person's list produces (a listed
site is a host with `/*` or a path prefix); where two path globs with inner wildcards have no single intersection the
result is nothing, so a limit can only ever give the extension less than the list allows.

The reload is what makes the new list bite, and it was measured rather than assumed: the library re-reads a content
script's `matches` when the extension is removed and loaded again, so a page loaded after the reload runs the script
only on a listed site, in a window that was already open before the reload as well as in a new one.

## Consequences

- A page that is already open keeps the script it ran; the new list applies to the next page it loads.

- An extension limited to a site list that is empty does nothing on any page until a site is added.
- `chrome.permissions.contains` still reports a granted origin outside the list as held; the narrowed manifest and the
  host-access answers do not honour it, so the extension cannot use it.
- `declarativeNetRequest` redirect and modifyHeaders rules follow the list once the reload completes, and block rules
  apply on every site, as in Chrome.
- A reload resets the extension's worker. The page tells the person before they change the choice.
- A private window runs a copy and changes none of this: the card is left out there, and the copy keeps the list it was
  made with.

## Reversibility

Easy. The choice is data in the profile's per-extension choices and the stage is one function; removing the card and the
stage returns every extension to the manifest it was installed with.
