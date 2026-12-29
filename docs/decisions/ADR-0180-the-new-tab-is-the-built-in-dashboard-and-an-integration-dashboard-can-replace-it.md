# ADR-0180: The new tab is the built-in dashboard, and an integration dashboard can replace it

- **Status:** proposed
- **Date:** 2026-10-29
- **Type:** product
- **Decided by:** the owner, in the integrations plan: the new tab is a dashboard like any other, one is in use at a time, and Orivon's own is always there to go back to

## Decision

Orivon's new tab is the built-in dashboard. A site can offer a dashboard of its own as an integration (`type: "dashboard"`,
with an `entry` page), and the person can choose it on `orivon://integrations/type/dashboard`; one dashboard is in use at a time.

- **Choosing is a severe grant.** A dashboard that draws what a person installed must read the list of it, which tells who they
  are and what they can do. Choosing an integration's dashboard asks one question at the highest risk, takes a second press, and
  then grants the standard `INTEGRATION_LIST_0_1` (group `read`, risk 10) to the site's origin, remembered. Choosing Orivon's own
  asks nothing.
- **The page is its site, served locally.** A new tab opens the dashboard's `entry` page in the site's origin, from the files the
  person accepted, in a session of its own that serves those files and nothing else and reaches no network. It gets the ordinary
  preload every website gets, so `window.orivon` and never `window.orivonNewTab`.
- **The list is answered by the browser.** `INTEGRATION_LIST_0_1` is a core standard: the browser answers it from the registry and
  no integration can answer it in its place. `list` returns one record for each installed integration and built-in: id, type,
  name, origin, built-in or not, standard codes, state, health and the reason when it is failing.
- **Orivon's new tab is the fallback.** It opens in the dashboard's place, with the reason in a banner and Try again and Change
  buttons, when the dashboard's integration is failing, its page did not load (a failed load, or an answer of 400 or above), its
  session could not be made, or the window is private and the row is not allowed in private windows. It opens with no banner when
  the dashboard was removed.

## Context

The new tab was a page only Orivon could supply. Integrations let a site offer parts of the browser (a score provider, a search
engine, a name resolver); the dashboard is the part the person sees most, and the one most worth replacing for a person who wants
their own start page. It is also the one that needs the most trust: a page that opens in every new tab, and asks what else is
installed.

## Alternatives considered

- **Give the integration's page the new tab's own bridge.** Rejected: that bridge is Orivon's page's alone (search, settings,
  featured apps), and a site's page has no claim on it. The list is a standard, which is how a site learns anything about the
  browser.
- **Show the dashboard from the site's server.** Rejected: a new tab would send the site a request every time it opened, and the
  site could change the page under the person. The files are the ones the person accepted, pinned.
- **Grant the list when the integration is added.** Rejected: adding it grants nothing it did not declare as a grant, and the
  list is not one a site can declare. The person chooses to make it the dashboard, which is the moment it matters.
- **Replace the view only on a restart.** Rejected: the person chose it to see it; the next new tab opens it.

## Reasoning

The two things a dashboard needs are a page and a list. The page reuses the sealed session of an integration host, so the proof
that nothing leaves it is the one that already exists. The list is a standard with a floor, so a page cannot ask for it without
the person's say and a module in the official folder carries its shape. A private window opens Orivon's own unless the row is
allowed there, because a private window is the place a person goes to be known less.

## Consequences

- A dashboard has the grant for as long as it is the dashboard or until the person takes it back from the site's info; taking it
  back leaves a page that cannot draw its list, not a broken tab.
- `INTEGRATION_LIST_0_1` joins the official standards; its module hash is pinned beside the others.
- An integration of any other type is unaffected. A dashboard with no `entry` page is refused at install.
