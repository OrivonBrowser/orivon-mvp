# `src/renderer/pages/integrations/`: the Integrations section of Settings

**What lives here.** The renderer side of the Integrations section of Settings (`orivon://settings/integrations`): the index of the
section's places, each with how many integrations the type holds, and the page of the place the address names.
`main.ts` is `mountIntegrations`, the section's body: it draws the heading with 'Add from a site...' and the current view, puts a
link back to the index over every view but the index, and tells Settings whether its line for the section carries the amber dot
(`Host.attention`); Settings owns the address, keeps the body across its redraws and tells it when back, forward or a link elsewhere in
Settings moved the address. `router.ts` turns an address
(`/integrations` is the index, then `/integrations/type/<type>`, `/integrations/entry/<id>`, `/integrations/health`, `/integrations/loading`, `/integrations/models`) into a place and
back, `section-path.ts` is the section's own path and the conversion to and from what Settings keeps, `state.ts` holds what main last sent,
`model.ts` is what the views work out from it with no DOM, and `redraw-gate.ts` holds a redraw while a row is being
dragged. `types.ts` says what a view, an integration's section and an index row are (a row names its glyph, drawn from [`../shared/integration-icons.ts`](../shared/integration-icons.ts) or `../shared/icons.ts`), and `registry.ts` lists them:
`TYPES`, `INDEX`, `TYPE_VIEWS`, `ENTRY_SECTIONS` and `PAGE_VIEWS`, one line each. `index-model.ts` works out the index's groups, counts and dots from the registry's rows; `views/index-view.ts` draws them. `views/` also holds the
generic list of a type (`type-list.ts`, which draws a group's `note` under its heading), the Scores list with its mixing switch above it (`scores-header.ts`), its row (`row.ts`, which draws a found domain's row too: the `foundWords` line of `model.ts`, a switch and Forget, no grip or menu), the sheet before a resolver is moved above the engine row of a group whose names the internet's DNS answers (`engine-sheet.ts`), 'Add from a site...', the two presses a removal and a way
back ask for, and the page of one integration (`entry.ts`, with one file for each of its sections in `sections/`, among them the Node runner section of a network node's page, `sections/runner.ts`, which asks main whether the node has one and opens its sheet), the
Health view (`health.ts`) and the Loading view (`loading.ts`). The Extensions type's views (the list of installed extensions, an extension's details and the keyboard shortcuts) are in [`types/extensions/`](types/extensions/README.md), mounted by one `TYPE_VIEWS` line; its address has places under it (`/type/extension/details?id=`, `/type/extension/shortcuts`), which `router.ts` reads through that folder's. The words the page puts around what main sends are in
`entry-words.ts`, and the line every row draws for what it uses (`views/row.ts`, the same under every type's list) is worded by `uses-words.ts`. The wallet's three types are the generic list with rows of their own (`views/accounts.ts`, `views/crypto.ts`, `views/address-lists.ts`, each a `typeList` with the `RowParts` it needs); `wallet-words.ts` holds their words and the place `orivon://wallet` shows each built-in Account. The AI agent list (`views/ai-agent.ts`, with its words in `agent-words.ts`) is the same list with the Default badge or Idle and Make default on each row, and says no AI agent is installed while none is; above the rows is the switch that lets an agent run at all (`ai.agent`, off until the person turns it on), which `Snapshot.agentsOn` and the `setAgentsOn` request carry and the hash `#ai-agent` gives the keyboard. The Payments list (`views/payments.ts`) draws the payment type's facilitators in the person's order and, under them, the rules for each payment type (`views/payment-rules.ts`, with the DOM-free part in `payment-rules.ts`), and, when the rules file is one this version does not read or a copy of one is kept, a note about the file (`fileWords`) with a button that asks main to set it aside, confirmed with two presses. An installed Account that declares a panel has one more button, 'Set up' while it lists no account and 'Open' after, on its row and on its own page (`views/account-setup.ts`, `views/sections/setup.ts`); main says whether this window offers it and how many accounts it lists, and `openSetup` shows its panel in a sheet over the page. The Models page (`views/models.ts`) lists the model connections of `LLM_0_1` in the order the base asks them and connects each kind in a sheet (`views/model-sheets.ts`, `views/model-rows.ts`); its words are in `model-words.ts`, its list logic, with no DOM, in `models-model.ts`, and its requests go through `models-client.ts`. A connected row that lists models also draws the person's choice of a model and an effort (`models-choice.ts` works out its options, with no DOM; `views/model-choice.ts` draws the two selects, the line under each and, on the person's Claude Code, Detect again). It is not read from the page's snapshot: it asks the `models` domain of [`../../../main/standards/`](../../../main/standards/)'s `models-domain.ts` and follows its `models.changed` topic. Libraries, a type with no integrations of its own to switch, has its list in `views/libraries.ts` (a row for each shared copy with the sites that use it, a line of its own when main found it unusable, and a Remove that takes two presses; what Remove all or a Remove did is said once to a screen reader through `announce`, and the line clears at the next press on the list) and its words in `library-words.ts`, among them what removing a copy does: a Web3site kept offline keeps its own file, a link to the copy, so the removal takes nothing from it, and the copy is kept again at that site's next load. The main side is
[`../../../main/integrations/`](../../../main/integrations/)'s `integrations-domain.ts`.

**Tied to Electron, entirely.** A sandboxed page; it reaches main only through the internal bridge.

**What it depends on.** [`../shared/`](../shared/) (the DOM helpers, the vertical drag engine, the row menu, the letter
tile and `service-icon.ts`, which draws the bundled mark a built-in row names, the `data:` icon main vetted for an installed row (`iconUrl`, set from the list's `icons` by `withIcons` in `model.ts`) or the tile, the load order table and the kit styles) the list of integration types in [`../../../contracts/integrations.ts`](../../../contracts/integrations.ts), and the rule and payment-type types of [`src/payments/`](../../../payments/) (`rules.ts`, `types.ts`), types only.
The row and group types in `types.ts` are a copy of the ones in main's `page-rows.ts`, because a page imports types, never
values, from main; a change to one is made in both. The one exception is the mark a row carries (`IntegrationMark`): it is a pure type of [`../../../trust/integration-mark.ts`](../../../trust/integration-mark.ts), imported as a type, and `../shared/integration-mark-view.ts` reads it again before it draws a chip between a row's name and its health dot, in a Loading row before its mode, after the name on the card of an extension, or beside the entry's name in its header.

**What it must never import.** `electron`, `node:*`, or a value from [`../../../main/`](../../../main/).

**Owner stream.** `shell`.

## Design notes

**The section is mounted into Settings, and Settings owns the page.** `mountIntegrations(root, host)` draws once per visit to
the section and returns what undoes it (the listener on main's events, the arm timer, the view that was on show). It reads the
place from `host.rest()`, writes it with `host.go` and `host.replace`, hears back, forward and a link elsewhere in Settings
through `host.onRest`, and scrolls through `host.scrollToTop`; it never reads `location` or `window`, and a view that needs the
address asks its context (`address()`). Every address a link writes starts with the section's path (`section-path.ts`), so a link
can be copied and opened in a new tab. Settings draws one line for the section and nothing under it: the places are listed by the
index, the page the bare address shows, and every other place has a link back to it above its title. What the body gives Settings is
whether something needs the person (`host.attention`), for the dot on that one line; `Host` in `types.ts` is what it needs, so nothing here imports from Settings.
Settings also asks `attention.ts` (`watchAttention`: a read of the same list with nothing drawn, again after each change main announces), so the line carries the dot while another section is open; while the body is on show it reports for itself and the watch reads nothing, and the line keeps the body's last answer when it is left.
A move between the index and a place keeps the keyboard with the person: the row they opened is gone after the move, so the link back takes it,
and the link back they used is gone, so the row of the place they left takes it (the row of its type, for an integration's own page).

**The stylesheet applies inside the section's body only.** `style.css` and the Extensions type's files are written inside
`.integrations-body`, because Settings draws `.layout`, `.row-control` and `.muted` of its own. The container is the section's body
element, which takes the whole width of the content.


**A feature adds a line, not a branch.** A row in the index, a view for a type that needs more than the list, a
section on an integration's page and a view for Health or Loading are each one entry in `registry.ts`. A type whose rows
need more than a name, a state and a switch (Accounts, Crypto, Address lists) gets a `TYPE_VIEWS` line and keeps the
domain's commands; the types the page hides are the ones `TYPES` leaves out.

**The Models page keeps its own state, because a sheet being filled in must outlive a redraw.** `ModelsPane` is made once and put back in the page each time the place is `/models`; it reads the `models` domain (`list`), follows `models.changed`, and draws again only the rows whose words changed (`diffRows` over each row's `signature`), so a connection whose health changes redraws its row and no other. A key is typed into a masked field, sent in `add` and cleared; no reply, row or banner holds it. The order is the registry's order of the rows that answer `LLM_0_1`: a move steps past the next connection of the person's, and the integrations that also answer keep their places (they are counted in one line and listed under Network nodes). The page says when a spent plan is asked again, never when its limit lifts, because no service states that time. `models-model.ts` builds a row from known fields only, so a field a reply carried beyond them never reaches the page. The choice is not applied by the page: a change sends `choose` with the one field that changed (changes of one connection are sent one after the other, and a select keeps the keyboard because it is never disabled), and the row is drawn again from the list that follows, so a refusal puts the select back to what main holds and says main's words beside it. The first option of the model select is Default, a choice the connection no longer lists is shown as a placeholder option that cannot be picked (picking Default or any model clears it), and the effort select is drawn while the model that runs takes an effort or an effort is chosen that it does not take (so it can be cleared).

**Accounts, Crypto and Address lists are the generic list with rows of their own.** Each is `typeList` with the `RowParts` it needs. An Account
row says where its keys live ahead of where it came from and, for an Account `orivon://wallet` holds, offers 'Manage in Wallet'; a Crypto row
reads Default, or Idle beside Make default; an Address list row says its path ahead of where it came from and keeps the Default badge and the
switch. Main states those words (`note`): an installed Account's come from its descriptors, a built-in's from its source. A private window that was
not told to run the built-in Account holds no row of it, so the Accounts list draws one in its place that says it is not available there and
where to turn it on.

**Every request is answered in main.** A page asks for a thing by name (`context`, `list`, `move`, `setState`,
`makeDefault`, `backToBuiltIn`, `remove`, `installFrom`, `findOne`, `findSource`, `setScoreMix`, `setAgentsOn`, `setScoreFilter`, and for one integration's page `entry`, `override`,
`setGrant`, `setUseGroup`, `setBudget`, `setPrivateWindows`, `restart`, `runner`, `openRunner`, `setup`, `openSetup`, and for the Payments list `paymentRules` and `setPaymentRule`) and main validates each field again and answers
`{ ok: true }` or a reason; the page decides nothing about what an integration may do. A refusal is put in words by
`refusalWords`, never shown as a code.

**The groups of a code are switched where the integration is held.** Under each code in 'Uses from your browser' the page of an integration lists
the groups main sent (`views/sections/use-groups.ts`): the module's words for the group, a chip with the risk the install question drew it with, and
a switch. A group the integration cannot do without is labelled Required; a group that an integration of its type could not be given is labelled Off,
not drawn as a switch that main would refuse; an integration Orivon turned off shows what each group is and offers no switch. The switch sends
`setUseGroup` for that group alone, and the page reads the integration again after main answers, so a switch main refused goes back to what main holds.

**The daily budget of a metered group is set where the integration is held.** The page of an integration lists the metered groups it
holds in 'Daily limits' (`views/sections/budgets.ts`): the words main made ("12,000 of 200,000 tokens used today", or "12,000 tokens used today
(no limit)", the calls refused) and a box that sets the budget. On the row of the AI agent that comes with the browser the box is empty while
it has no limit and says "No limit" where a number would be; a cleared box is sent as no limit, and the row of any other holder never takes an empty box. The row and its box are the ones Settings draws for a site and the Uses page of the site-info popup draws under a site's metered group (`../shared/budget-row.ts`); a number that is not
a whole number inside the bounds main sent is never asked for, and the page reads the integration again after main answers, so the row
shows the budget main holds.

**A row is told apart from the others of its integration by its key.** One integration answers several codes,
namespaces or schemes, with one row each and one id, so the page names a row by both (`rowKey`), counts an integration
once in the index however many keys it answers, and moves a row only among the rows of its own key.

**The page is drawn from one read of the registry.** The index, the view and the dot on Settings' line are drawn together from the same
snapshot, and a change main announces fetches it again. A redraw replaces the nodes, so two things keep it from taking
something from the person: a press on a grip holds the redraws that arrive until the release (`redraw-gate.ts`), and every control
carries a `data-focus` key, so the keyboard comes back to it. The armed state of a removal or a way back lives in
`views/two-press.ts`, not in a view, and a redraw that lands while it waits draws it still armed. The Dashboard choice keeps the row
the person picked, and a Use pressed that main has not answered, the same way (`views/dashboard.ts`): a draw shows that pick again
unless the row is no longer offered or has become the dashboard, and leaving the place forgets it.

**A draw for a change main announced keeps the row elements that change did not touch.** The first Web3 Score answer lands a moment
after the page opens, and any node, health or setting change can land under a gesture, so the generic list (`views/type-list.ts`)
keeps the `li` of each row whose words are the same as in the last draw (`rowSignature` in `model.ts`: the row without its mark, its
group, its place among the rows, whether its Remove is armed, a private window) and moves it into the new list. A mark that changed is
drawn on the element the row already has (`remark` in `views/row.ts`). A draw for anything else (a place, a command's answer through
`refresh`, an armed button, `repaint`) has `PageContext.keepRows` false and makes every row again, so a control the person flipped
shows what the registry holds; so does a row whose type words or controls it itself (`RowParts.words`, `RowParts.control`), for
those read more than the row. A row whose words did change is made again. A press on a grip holds the redraws from the press
(`onGrab` of the drag engine), not from the first move that starts the drag.

**A verdict that lands changes a mark and draws nothing again.** The Web3 Score providers answer for each row one after another, and each
answer is a change main announces: on a loaded machine that was a redraw every few hundred milliseconds for ten seconds, and a control
under a press was replaced each time. When a read of the registry differs from the last draw only in the marks its rows wear
(`shownWithoutMarks` in `model.ts`) and no command or armed button asked for a draw (`rebuildRows` in `main.ts`), the page asks the view
to draw the marks where its nodes stand (`TypeView.remark`, `PageView.remark`) and replaces nothing. The lists do it on the row elements
of the last draw, the index has no mark to draw, and an integration's page repaints for a mark of its own rows and otherwise asks main
again for its detail and, through `EntrySection.remark`, for what a section follows outside the registry (the Set up button's count of
accounts), drawing only what changed. A view with no `remark` is drawn again as before.

**A copy that serves a group stays in it when its switch turns it off, until the page is drawn from scratch.** Main lists in `servedBy`
only the rows that are on, so a copy switched off would leave its group under the hand that pressed its switch, with the keyboard on a
control that is gone. `PageState` keeps what each group has listed (`keepServed` in `model.ts`) and puts a listed copy that is off back
in the group's `servedBy`, in the place its order gives, drawn as any off row; the router is not told, so it serves nothing meanwhile. A
change main announces, a command's answer and a switch turned back on keep the list; a place drawn from scratch (`main.ts` `draw`, when the
place differs from the last one) and a new visit to Settings start with only what serves. A row the registry no longer holds, or one that is not
off, does not stay. The row under its own key is listed whatever its state, so it needs nothing.

**The order is the person's, kept by main.** A drop or an Alt+Up / Alt+Down names the place the row should land among the
rows of its key (`dropIndex` counts it once the row is lifted out) and main renumbers the group; the page waits for the
registry to say where the row went before it moves anything, and takes one keyboard move at a time.

**A built-in is turned off, never removed.** A built-in row has a switch and a menu without Remove, and the domain's
`remove` refuses it, so no one can lock themselves out of the ecosystem from this page.

**A row Orivon turned off cannot be turned on from here.** A row that carries `turnedOff` (main's `revocationOf` dep of
the domain, the reason the revocation list gave) reads 'Turned off by Orivon: <reason>' in full strength, has no switch,
Default or Make default, and shows Remove on the row itself when it is installed and the window is normal. Main refuses
`setState` to on and `makeDefault` for it (`turned-off`), whatever a page asks.

**A private window lists what runs there and changes none of it for good.** The page then draws a banner saying
'Integrations are added, removed and allowed in a normal window.', the rows without Remove and no 'Add from a site...'.
Moves and switches still work and last until that window closes.

**An integration's page draws what main sends and decides nothing.** `entry` returns the whole detail (the words for its grants
and uses, the verdict on its install tests, who answers each code for it, the sites that use it), and the page asks again
whenever the registry changes, drawing the last one meanwhile. Its sections are lines in `ENTRY_SECTIONS` ordered by `order`;
a section that has nothing to say returns null. 'Uses from your browser' keeps which line has its list open outside the view
(`views/sections/choosing.ts`) so a redraw does not close it under the person; the first choice of the list is the browser's own
and stores nothing.

**'Allow in private windows' is a switch in a normal window and words in a private one.** It is off for an installed
integration until the person turns it on and on for a built-in other than the Account; the copy it makes is taken when a private window opens, so
the line under the switch says a window already open is not changed. In a private window `setPrivateWindows` is refused, so the
page shows the answer and 'Change this in a normal window.'. When Orivon turned an integration off, the page says why and
draws no switch; Remove stays.

**Health lists what is not working and what can be done about it.** `problemRows` picks the integrations that have a card, one
for each however many keys it answers: one Orivon turned off (first), one that fails, and one that cannot answer until the
person acts. A row the person switched off is not a problem. `healthCard` works out what a card offers, so `health.ts` only
draws it: Details always; 'Use the built-in instead' for an installed integration whose group can go back; 'Find one' for the
code a row lacks a provider of, when this build has the sheet that finds one; 'Report this problem' for a row that fails and for one
Orivon could not start, when this build can open the report (a setup the person owes has none); Remove, with the reason, for an installed
integration Orivon turned off. A built-in has no way back and no Remove. A row Orivon could not start is worded as its reason alone
(`Could not start in the background`), not as a setup the person owes. The press sends the row's id, and main decides from the health it reads
whether anything opens, so a row that has recovered opens nothing. The amber dot (on the index's Health row and on Settings' line for the section) is lit exactly when Health has a card or a site that records this version of Orivon cannot read are kept for (`Snapshot.kept`, from main's list): each of those has a card of its own above the others, with the words main wrote and a button that sets the records aside after two presses (`setAsideKept`), which main answers with the copy of grants.json it made first; the page keeps that answer's line until the person leaves the view, as the card goes with the records. The first press adds main's `confirm` sentence under the card (what a set-aside ends, and that a newer version of Orivon will no longer find the records), and the line after the second says what could not be finished (`setAsideWords`: the site's leftovers, anything the records held that was not taken back). The copies stay listed under the cards (`Snapshot.copies`, `copyWords`) so the person can find them. A private window lists the card and offers no button.

**Loading is the load order table, drawn as it is in the shared kit.** The table is the registry's data-gathering rows: it reads
them from the page's snapshot (`registryTable`) and sends each change, a mode (`setState`), a place (`moveInList`) or a whole
arrangement (`arrangeLoading`), to the integrations domain, which is where the order is kept. `LoadingSettings` follows the two
settings its notes depend on (the Swarm node's switch and the lookup service's) and writes none, because they are also changed
from Settings and from the toolbar's Available networks. A redraw that arrives while a row is dragged waits for the drop, as it
does in a type's list. A record type no row gathers keeps a place in the list, which main sends as a gap beside the rows
(`Snapshot.gaps`, put with the rows by `loadSources`), and the table draws it where it stands as a 'No source yet' row. The row is
not a source, so it has a grip and no mode, and it moves like any other: the place a drop names counts the rows as drawn, and
`listIndexFor` turns it into the registry's own count, which also holds the places of types a source gathers now and the table
does not draw. Its 'Find one' sends `findSource` when this build has the sheet (`canFindSource`), and a source for the type that is
installed takes the row's place.

**The Payments list draws an unordered group as an ordered one.** The registry keeps the payment type's rows as an additive group, because a payment uses every
facilitator that is on; the person's order only ranks the routes they offer. The list therefore draws the group with a grip, a place number and Alt+Up /
Alt+Down, and the registry's `move` renumbers it as it does any other. Its rules are not rows: the page asks main for them (`paymentRules`), sends one
change at a time (`setPaymentRule`, a rule or `null` to clear it) and draws what main kept, so a rule main refused turns its switch back. A fee limit being
typed is kept by the view across a redraw. A private window runs no payment, so the registry lists no facilitator there: the list says payments are not available and draws neither facilitators nor rules.
