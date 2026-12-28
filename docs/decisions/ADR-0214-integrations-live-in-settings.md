# ADR-0214: Integrations live in Settings, at `orivon://settings/integrations`

- **Status:** accepted. Supersedes [ADR-0160](ADR-0160-integrations-have-their-own-internal-page.md) where it makes Integrations a page of its own; its layout, commands, rows and refusals stand.
- **Date:** 2026-11-05
- **Type:** product / architecture / security
- **Decided by:** owner ("the Integrations does not need a new page and can live directly within orivon://settings/integrations"); AI recommendation for the details below
- **Builds on:** [ADR-0160](ADR-0160-integrations-have-their-own-internal-page.md) (what the section shows and does)

## Decision

The Integrations UI is the **Integrations section of Settings**. Its address is `orivon://settings/integrations`, and every place in it is
below that: `/type/<type>`, `/entry/<id>`, `/health`, `/loading`, and under `/type/extension` the details of an extension and its
keyboard shortcuts. There is no internal page called `integrations`.

- **Old names still answer.** `orivon://integrations/<rest>` and `chrome://integrations/<rest>` are read as `orivon://settings/integrations/<rest>`,
  and `orivon://extensions/<rest>` and `chrome://extensions/<rest>` as `orivon://settings/integrations/type/extension/<rest>`, through the table of
  moved pages that the address bar, a link, a saved tab and the tab's own navigation guard all apply.
- **The types are nested in the one Settings sidebar.** Under the section's name the sidebar lists the places of the section (Network
  nodes ... Libraries, then Health), each with how many integrations it holds and the amber dot Health lights. The section
  has no second column of its own, so the list keeps the full width of the content. On a narrow window the places follow the
  section's name in the sidebar's strip.
- **The section is a body.** Settings gives a section with a body its own part of the address (what follows `/integrations`, with its
  query and hash) and leaves the body alone when the page redraws, so a drag, a half-typed fee limit or an armed removal survive
  a change made elsewhere. Back and forward, and a link elsewhere in Settings, tell the body that the address moved.
- **Links into it stay in the tab.** Settings' own links (Scores and Loading in Web3, Extensions in Apps, the extensions' keyboard shortcuts,
  Link schemes in a Web3site's permissions) show the place in the Settings page itself. A link from anywhere else (site info,
  the Available networks popup, the Extensions menu, a new tab's dashboard button) takes the person's one Settings tab there.
- **Settings search finds the places.** Each type, Loading and Health is a searchable entry of the section, and it opens that place.
- **The Settings document now holds the integrations and extensions powers.** The `integrations` and `extensions` domains answer
  the Settings page, and the Settings page no longer shares `settings` with another page. Everything those domains do is still decided
  in main: every field is validated again, the caller is authorised by the page the shell registered and never by what the page says,
  and a private window refuses what it refused before. What changes is who can ask: a script that runs in any Settings control
  can now ask to install from a site, remove, grant, make default, install an extension and record a shortcut, where before it
  could reach only the Settings powers (passwords, clearing data, Web3sites). Those are of the same class of trust.

## Context

The owner decided that a second page for Integrations was not needed. The first design gave it a page of its own because other
surfaces link to a place inside it; a section of Settings that owns its part of the address serves those links as well, and the person
keeps one place for every choice the browser lets them make.

## Alternatives considered

- **Keep the page and link to it from Settings.** The state before this decision. Rejected by the owner: a person opening Integrations leaves
  Settings for a second tab that looks like Settings, with a second sidebar.
- **A second column of types inside the content.** Rejected by the owner in favour of the types nested in the Settings sidebar: it
  left about 590 pixels for a row that needs about 800, and made two navigations side by side.
- **Rows of controls, as the other sections are.** Rejected: the section is a list of records with an order, a state and a page each, and
  the redraw that rebuilds a section's rows would drop a drag in progress.
- **Move the code under `settings/`.** Deferred: it needs about fifty import changes and no behaviour changes. The code stays in
  `src/renderer/pages/integrations/`, and the Settings section mounts it.

## Reasoning

Everything the section shows is still main's answer: the renderer holds no rule the registry does not. Moving it is therefore a matter of
who may ask, where the address lives and how the renderer keeps its state, and each of those has an answer that does not touch the
registry, the commands or the contracts. The widening of the Settings document's powers is the cost, and it is paid for by the fact
that main validates and authorises every call by the page it registered, and by the Settings page already being the page that holds the
browser's most sensitive controls.

## Consequences

- An XSS in any Settings control reaches the integrations and extensions commands as well as the Settings ones. The mitigations are the
  existing ones: a strict content-security policy on every internal page, DOM built with text nodes, and main's validation of every field.
- Every link that opened the Integrations page now navigates the person's Settings tab (a full load when the tab shows another place, so
  what was half typed in another section is lost, and Back returns).
- Pixel baselines of every Integrations state are recorded again, because the layout changed.
- The tab shows Settings' own icon for the section; the glyph that stood for the page in the tab strip is gone.

## Reversibility

- **Cost to reverse:** moderate. The domains' page lists, the table of moved pages and one Vite entry change back; the renderer code is
  the same code behind a different mount.
- **What would make us revisit:** a Settings control found to run content a site chose, which would make the wider powers of the Settings
  document unacceptable; or a measured wish for the registry to be reachable from a window that has no Settings tab.
