# ADR-0187: Widgets are pages of other Web3sites, placed by the dashboard

- **Status:** proposed
- **Date:** 2026-10-30
- **Type:** product
- **Decided by:** the owner, in the integrations plan: a site can offer small pages for the person's new tab, the person adds them one at a time, and the dashboard decides where they go

## Decision

A Web3site can offer widgets in its manifest (`widgets`: an id, a name, an `entry` page and an optional smallest size). A widget is
a page of that site, not an integration: the person adds one from the site's info popover (the row under "Brings its own", marked
Widget), is asked one question at low risk, and the browser keeps a row of the dashboard type, keyed `widget:<id>`, in the group of
its own that is additive. Adding a widget never changes which dashboard a new tab opens.

- **A widget grants nothing.** It runs as its site, in the session its site has under the placing tab's tunnel choice and with the ordinary preload, and holds whatever
  that site already holds. The row has no principal, no declaration and no files of its own; removing it is deleting the row.
- **The dashboard places widgets.** `WIDGETS_0_1` is a standard the browser answers itself (`coreAnswered`): `list` tells a page the
  widgets the person added, and `place`, `move` and `remove` show one inside the page that asks, at a rectangle counted from the
  top left of that page's area. The two groups are asked in one question: see the widgets (risk 3), show them in the page (risk 4).
- **A placement is a view laid over its tab.** The widget's page is a view of the window placed directly over the tab that asked,
  kept inside the area the tab fills (the part outside is cut; one wholly outside, or cut to less than the widget's minimum or 48 pixels, is not shown), moved when the page reports a
  new position, shown only while that tab is in front, and ended with `remove`, with the tab's next page or with the tab. The
  browser's own panels and popovers stay above it. A page holds at most eight, and moves or removes only what it placed.
- **The page is locked to its own address.** A widget cannot navigate to another page or site and cannot open a window.
- **A widget is not listed as a dashboard.** `INTEGRATION_LIST_0_1` does not tell of it, the dashboard choice does not offer it,
  and in a private window only a widget the person let in there is shown.

## Context

A dashboard an integration offers can show the person's own start page, but a start page of one site cannot show what other sites
offer. A person who wants the weather of one site and the clock of another on the same page would have to run both as the
dashboard's own code. A widget lets each site offer one small page, and leaves the layout to the dashboard the person chose.

## Alternatives considered

- **Embed the widget in a frame of the dashboard's page.** Rejected: a frame runs under the dashboard's origin policy. The widget
  needs its own session and its own grants, and the dashboard would have to trust every site it embeds.
- **Make a widget an integration with a declaration and a grant.** Rejected: a widget asks for nothing the browser answers, so
  there is nothing to declare and nothing to grant; an integration's files, record and principal would only add a way for it to
  differ from the site the person already knows.
- **Let the page lay the widgets out in the page's own frame, and give the browser the sizes.** Rejected: the browser would have to
  follow the page's scrolling and layout from the outside; a page that reports the rectangle it wants is the simplest thing that
  works for any layout.
- **Show a widget over the whole window.** Rejected: it could cover the address bar and the browser's own controls, which a page
  must never do.

## Reasoning

The row is the person's choice, the question names the widget and its site, and the widget can do only what that site can already
do. What needs a decision is where the widget draws, and a page asking for a rectangle of its own area, cut at that area's edge,
cannot reach beyond the page that asked.

## Consequences

- `WIDGETS_0_1` joins the official standards; its module hash is pinned beside the others. Both of its groups are in the `read`
  section, at the module's own risk (3 and 4): nothing leaves the page that asks, so neither group is a write, which the reach
  table would count as a way to carry data out.
- A widget's view follows its page by the page's reports, and by a short check that catches what no event announced (a tab
  switched, a window resized); a page that stops reporting leaves its widgets where they were.
- A widget shows only where a dashboard places it. This decision gives dashboards the standard; it does not give Orivon's own new
  tab a place for them.
