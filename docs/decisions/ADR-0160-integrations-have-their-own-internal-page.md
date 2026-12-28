# ADR-0160: Integrations have their own internal page, `orivon://integrations`

- **Status:** superseded by [ADR-0214](ADR-0214-integrations-live-in-settings.md) where it makes Integrations a page of its own; the rest stands
- **Date:** 2026-10-28
- **Type:** product / architecture
- **Decided by:** owner (an internal page of their own, a sidebar of types, order set by dragging, a page for each integration); AI recommendation for the layout below
- **Builds on:** [ADR-0157](ADR-0157-integration-grant-and-per-profile-registry.md) (the registry this page edits and what a private window holds)

## Decision

The registry of integrations is edited on one internal page, `orivon://integrations`, and nowhere else. It is its own
page, not a section of Settings and not a tab of the Extensions page.

- **The layout.** A sidebar of types with how many integrations each holds, then Health. The main pane is the list of the
  chosen type: its name and one line, then its rows under a heading for each key (`Ethereum network · ETH_NET_0_1_READONLY`).
  A key that no row answers says 'Nobody provides this yet'. The address names the place (`/type/<type>`,
  `/entry/<id>`, `/health`, `/loading`), so a link goes straight to it.
- **A row.** A grip and its place when the group is ordered, a tile, the name with its origin or 'Built in', how it is
  doing in words and a coloured dot, and the control its group asks for: a switch for an ordered or additive group, the
  Default badge or Make default for an exclusive one (and for a key that keeps a default). A menu holds Details, Move to
  top and bottom, and Remove for an installed row, which takes two presses.
- **Order is the person's, set by dragging.** Rows are moved by the grip (the vertical drag engine the bookmarks page
  and the load-order table share) or by Alt+Up and Alt+Down; Escape puts a drag back. Order is meaningful for ordered
  groups only, so only they show a grip.
- **Back to the built-in.** Under each exclusive or ordered key, a link of two presses. A link scheme with no built-in reads
  'Ask each time'.
- **One set of commands.** The page asks main for `list`, `move`, `setState`, `makeDefault`, `backToBuiltIn`, `remove`,
  `installFrom` and `findOne`, and main checks every field again. `makeDefault` on an exclusive group replaces the active
  row (the old one stays installed and idle) and on a key that keeps a default moves the default. Every later view of a
  type, an integration or the Health card uses these commands and adds none of its own for the same change.
- **A built-in is turned off, never removed.** The page gives a built-in a switch and no Remove, and the `remove`
  command refuses it. The registry refuses the removal whichever path asks (this command, a site's Delete, an uninstall
  flow, a revocation-list entry, which turns a built-in off at most), and a test drives each.
- **The Extensions page is the Extensions type of this page.** Its list, an extension's details and the keyboard shortcuts
  are views at `/type/extension`, `/type/extension/details?id=` and `/type/extension/shortcuts`, and `orivon://extensions`
  and `chrome://extensions` are read as those places (a table of moved pages, applied by the address bar, a link and a saved
  tab alike). A built-in extension is listed with a switch and no Remove, on its card and on its details; the extensions
  domain's `remove` and the toolbar menu's remove refuse it. One that is not installed (a profile that never held it, or lost
  it) stays in the list as 'Off.' with a Turn on press, never as a removed row. An extension's details link to its page in
  the registry, where the codes it holds, what uses it, its updates and its health are kept.
- **A row Orivon turned off is told in words, with no way back on.** Its health reads 'Turned off by Orivon: <reason>'
  in full strength, it has no switch, Default or Make default, and an installed one shows Remove on the row itself
  (two presses). `setState` to on and `makeDefault` refuse it with their own words, so a person cannot undo a
  revocation from this page; a built-in turned off this way keeps the words and has nothing to remove it with.
- **A private window.** It lists the built-ins and the installed integrations the person allowed there. Order and state
  changes work and last until that window closes. 'Add from a site...', Remove and the private-windows switch are absent,
  with the words 'Integrations are added, removed and allowed in a normal window.'; main refuses each of them as well.
- **Where a feature plugs in.** One line each in the page's registry file: a sidebar line, a view for a type that needs
  more than the generic list, a section on an integration's page, a view for Health or Loading.

## Context

A person's choices across the sixteen types used to be spread over Settings sections, the Extensions page, the Apps
cards and the link-scheme choices, so nothing could show what answers for what, in whose order. The owner decided the
page should be one place, with a sidebar of types, a drag order and a page for each integration, and that it is an
internal page of its own so that it can be linked to from site info, error pages and the Health card.

## Alternatives considered

- **A section of Settings.** Rejected: Settings sections are rows of controls, searched by label; this is a list of
  records with an order, a state and a detail page each, and other pages need to link to a place inside it.
- **Grow the Extensions page.** Rejected: an extension is one of sixteen types, and the page would have to carry the other
  fifteen under a name that says one.
- **A table with one column per type.** Rejected: the types group differently (one active, tried in order, all on), and a
  table would show the same controls for rows that mean different things.
- **Ask for a confirmation dialog on Remove.** Rejected: the shell asks nothing in a native dialog for a change of this
  size; two presses on the control itself are the pattern the other pages use.

## Reasoning

The registry already knows each row's group, key, order and state, so the page is a view of it: it holds no rule the
registry does not, and every refusal comes from main. Keeping the page generic and the type-specific parts as registered
views lets each later type (Accounts, Crypto, Address lists, Payments, Libraries) appear with a line and a view, and
stay hidden until it has something to show.

## Consequences

- Every package that adds a kind of integration adds a line to the page's registry, and its commands to the one domain.
- Settings links here for what it used to hold; those moves are made by the packages that own them.
- A row's health words come from whatever reports it; until something does, a row is working unless it is off.

## Reversibility

- **Cost to reverse:** moderate. The page is renderer code over a domain in main; the registry and its files do not change.
- **What would make us revisit:** a person who cannot find where an integration is set because a type is hidden, or a
  type whose rows the generic list cannot show.
