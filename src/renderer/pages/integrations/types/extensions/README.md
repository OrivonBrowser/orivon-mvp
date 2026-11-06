# `src/renderer/pages/integrations/types/extensions/`: the Extensions type of `orivon://settings/integrations`

**What lives here.** The views of the Extensions type, drawn under its name in the Integrations section of Settings at
`/integrations/type/extension`: the list of installed extensions, `/type/extension/details?id=` and `/type/extension/shortcuts`.
`view.ts` is the type's view (`extensionsView` in the page's `TYPE_VIEWS`): it draws the type's name, its two tabs and the
view the address names, and gives that view the page's state and its own context. `router.ts` turns the path below
`/type/extension` into a place and back, `state.ts` holds what main last sent, `rows-key.ts` says what of the registry's rows the
view compares between two draws, and `types.ts` says what a view, a details section and a card badge are. `registry.ts` lists them, one line each: `EXTENSION_VIEWS`, `DETAIL_SECTIONS` and
`CARD_BADGES`. `views/` holds a view per place (the list, the details, the shortcuts page), the three chips a card shows
(`views/chips.ts`), the Web3 mark it wears after its name (`views/mark.ts`) and `extensions.css`, which the Integrations stylesheet imports and which applies inside the section's body only; `sections/` holds the details sections
that are not part of a view's file. The main side is [`../../../../../main/extensions/`](../../../../../main/extensions/)'s
`extensions-domain.ts`, which the page asks for the list and the details (its `pages` is `settings`). A view reads where it is from its context's `address()`, never from `location`: the address belongs to Settings.

**Tied to Electron, entirely.** A sandboxed page; it reaches main only through the internal bridge.

**What it depends on.** [`../../../shared/`](../../../shared/) (the DOM helpers, the letter tile and the kit styles) and the mark chips (`../../../shared/integration-mark-view.ts`), and
the Integrations page's own types and `command` helper (`../../types.ts`, `../../views/command.ts`), for the one press
that reaches its registry. The row and details types in `state.ts` are a copy of the ones in main's `extensions-view.ts`,
because a page imports types, never values, from main; a change to one is made in both. The one import from outside the page is the type `IntegrationMark` of [`../../../../../trust/integration-mark.ts`](../../../../../trust/integration-mark.ts), as in the parent README. `BASE` in `router.ts` is a copy
of the path `extensionsPath` builds in main's `internal-pages.ts`.

**What it must never import.** `electron`, `node:*`, or a value from [`../../../../../main/`](../../../../../main/).

**Owner stream.** `shell`.

## Design notes

**`orivon://extensions` names this type.** The address bar, a link, a saved tab and
`chrome://extensions` all read `orivon://extensions/<rest>` as `orivon://settings/integrations/type/extension/<rest>`
(`MOVED_PAGES` in main's `internal-pages.ts`), and the page itself is only `settings`.

**A feature adds a line, not a branch.** A details section, a card badge or a view is one entry in `registry.ts`, and
the main side adds what it shows through `DETAIL_PARTS` and `ROW_PARTS`, so a feature never edits the list or the
details view itself. The views are given their registries instead of importing them, which keeps the registry file free
of an import cycle.

**Every request is answered in main.** A page asks for a thing by name (`context`, `list`, `details`, `shortcuts.*`,
`revokePermission`) and main validates each field again; the page decides nothing about what an extension may do.

**The card's three chips are main's words.** Where the extension came from, how far it reaches and how the Web3 Score
judged it arrive in the row's `parts.chips` with a tone; `views/chips.ts` draws them as the kit's badges, so the access
chip is the colour of the install question.

**The card's Web3 mark is the registry row's.** The mark the Web3 Score providers gave the extension belongs to its row in the
Integrations registry, which the Integrations page holds and main names on each card (`parts.integration.rowId`: the built-in row
for an extension the build ships, else the `chrome-extension://` row). `views/mark.ts` draws it after the name, from the page's
context (`markOf`), and `rows-key.ts` puts the mark into what the view compares between two draws, so a verdict that lands redraws
the cards without a reload. The card of a built-in extension that was taken away wears the mark of its row too.

**A built-in extension has a switch and no Remove, and one that is not installed stays in the list, off.** A row from main carries `builtIn`, which leaves Remove off its card and its details; the list reply carries the built-ins the build ships
that are not installed (`absent`), and each is drawn as 'Off.' with a 'Turn on' press that is the row's own switch on the
Integrations registry (`turnOnBuiltIn` in the context), so the person is never without a way to have it back. The details section 'Permissions and uses' links to the extension's own page in the registry (`parts.integration.rowId`). A private
window lists none, since it installs nothing.

**The view draws itself again when its own data changed.** An Integrations change that is not about an extension (the snapshot's extension rows are compared) leaves the view as it is, so an open select or a message stays. The page's state tells `view.ts` when the registry or Developer mode
changed (`extensions.changed`, `settings.changed`); the view asks the page to draw, and each view fetches its data again
while keeping what is on screen until it arrives.

**A private window lists only the extensions allowed there, and changes none.** The page then draws a banner saying so,
the cards without the on/off switch and Remove, no install control and no "Private windows" card: those are done in a
normal window, and what a private window holds is a copy that nothing is saved back from.

**Its stylesheet is held to `.ext-view`.** The Integrations page has classes of its own with the same names (`.banner`,
`.link-btn`, `.empty-state`), so a rule here that is not about one extension class starts with `.ext-view`.
