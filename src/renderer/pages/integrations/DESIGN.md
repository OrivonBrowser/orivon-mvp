# Why the Integrations section is shaped as it is

This file holds why the code in this directory has its shape. It is read only when changing a decision here; the README is the map.

**The list of every package and a package's Info page head themselves.** Each draws its own title (a hero, or "All packages" over its chips), so the
section's heading, its line and "Add from a site..." are left out above them (`hasOwnTitle` in `back-link.ts`): a second heading would be two titles. Info is
reached from the shelf on the index and from the grid, so its link back goes to the list drawn last (`backFor`), and to the index when none was drawn.

**The chips of the grid are the index's types that some package holds.** `filtersOf` reads the types from the index lines and asks each package what it holds
(`providesOf`), so a type added to the index has a chip as soon as a package holds it, and a type nothing holds has none. A chip that was chosen and then
has no packages (a package removed meanwhile) falls back to "All".

**Info draws the grants of the whole package from each integration's own page.** It reads `package`, then `entry` for each member, in parallel, up to
`MAX_DETAILED` of them, and shows one line for each grant: Required when any member cannot do without it, then On, Off, or On for some. The rows are the site
popup's (`../shared/grant-rows.ts`) with a state in place of the switch, because an integration's own page is the one place a grant is changed. A member whose
page could not be read, or that was left out by the cap, is said under the list rather than left as an empty list that reads as "holds nothing".

**The Web3 Score level is shown for an installed package only.** A built-in package has no offering origin to rate, so it shows none. An installed one shows
the level and who judged it that `package` answers for its origin; nothing is worked out here.

**A package wears the Web3 mark only when all of it is Web3, and the index follows it.** A package is a grouping for the person's eyes, never judged as a whole, so the card and the
Info page's hero show the mark only when every integration of it that wears a mark is at Level 4, with none unjudged (Web?) and none lower; otherwise the slot beside the name is
hidden and nothing stands in its place. A warning any integration carries stays on the mark that is shown. Main works the mark out from the verdicts the rows wear (`levelMark` of a
package, `web3PackageMark`), so the card, the hero and the rows of the section never disagree; the page only draws it, with the painter every row uses. The Info page draws the mark of
each integration too, beside its name, from the `levelMark` main puts on each member of the package (the same mark that member's row wears; an always-on protocol has none), so the person
sees which integration keeps a package from wearing one. The cover and the hero are dark in both themes, and a stylesheet may place a mark but never recolour it (`web3-marks.css`), so
in the light theme the mark stands on a light plate (`card-mark.css`) and in the dark one on the cover; the list of integrations is on the card's own surface and needs no plate. The index
skips a redraw for a verdict that lands (its tiles show no row's mark), but a card does show one, so `remark` there reads the cards again: when only marks changed
(`PackagesFeed.marksOnly`, which leaves out the card's mark and each member's: `withoutMarks`) the new marks are shown on the cards that stand (`Shelf.showMarks`), because verdicts
land one after another while the page opens and a card drawn again under the pointer would cut a press; any other change draws the index again. The Info page does the same for its
own slots (the hero's and one for each integration): a read that differs only in marks changes the chips where they stand. A new mark does not drop the picture the feed holds for its
package. The list of every package has no `remark` and is drawn again for every announcement, which reads the cards as well.

**Open GUI asks main to open the page; the link's address is for reading.** The card and the Info page are drawn inside the Settings page, and a page of the shell stays on its own
place (`guardInternalView` refuses any navigation to another of the browser's pages and opens only websites), so following `orivon://integrations/GUI/<name>` from there opens nothing.
`guiLink` makes the anchor keep that address, for reading and copying, and a press asks main through `ctx.openPage` for the package's page, as Settings' other links to another page do.

**The wheel over the shelf moves the shelf, not the page.** A vertical turn over a shelf that holds more cards than it shows moves it sideways and holds the page still, so the
person who points at the shelf and turns the wheel sees the shelf move; with all its cards in view the shelf takes nothing and the page scrolls. The rule is `shelf-wheel.ts` (a turn
that is mostly sideways, a trackpad swipe, stays the browser's, which scrolls the shelf itself; a turn with the control key is a zoom). The listener is not passive, because it
calls `preventDefault`. The shelf snaps on a card, which would put every notch of the wheel back, so it stops snapping while the wheel turns (`pwo-wheeling`) and snaps on the nearest
card once the wheel rests.

**A change that no card shows leaves the shelf as it stands.** Main announces changes while the browser starts (a route, a node's health), and the index is drawn again for each. The
shelf may be moving under the wheel then, so `views/index-view.ts` draws only the tiles when the cards are the ones the shelf shows (`PackagesFeed.version`).

**A description and a homepage are text and a plain link.** The description is the site's own words: it is split into paragraphs and set as text, never read as markup.
The homepage and the origin are links only when they are plain `https` addresses with no credentials; anything else is shown as text.

**Settings' search gets its package rows from a watcher.** A section's rows are what Settings' search finds; a package's row exists only once main has said which
packages there are, so `integrations.rows` is read when searching and `watchPackages` (`packages-watch.ts`) fills it from the same `packages` read the shelf
uses, at start and after each change main announces. It keeps the last list when a read fails, so a search never loses a row for a read that failed.

**The router reads the one rule for a package's name.** `router.ts` imports `isPackageName` from `src/integrations/package-name.ts`, which is pure, so an address
with a name main would refuse is the index and not a page that asks about nothing.

**Removing a Library copy takes nothing from a Web3site that is kept offline.** Such a site keeps its own file, which is a link to the copy, so the
removal leaves it whole, and the copy is kept again at that site's next load. `library-words.ts` says so above the list.

**A type's page is framed by `main.ts`, not drawn by its view.** The title with its count and glyph, the line under it and 'Add from a site...' are one
persistent frame (`views/type-frame.ts`) that `main.ts` shows for a type's place, so a draw of the body never moves 'Add from a site...' to a new parent: the
section keeps that one element across draws and a move would drop the keyboard from it. The count and the glyph are read from the type's line of the index
(`typeHeadOf` in `index-model.ts`), so the number on the page is the number on the index. The section's own heading is left out over a type, as over Info
(`hasOwnTitle` in `back-link.ts`): the frame heads the page.

**There is one PATH strip for each group, not one for the page.** A type's list holds a group for each code, name ending, site or scheme, and what happens to a
request is decided inside one group (the first row that is on answers, or the one row chosen does). `pathOfGroup` in `path-model.ts` builds a path from the group's
rows (and the rows listed under it from another key), `views/path-strip.ts` draws any path, and a view with a path of its own builds one with `orderedPath` or
`exclusivePath`. Additive groups have none: every row that is on is available, so nothing is decided. A group with nothing on ends in "no answer"; an AI agent
that is chosen while the switch for AI agents is off ends in "AI agents are off", because the row is chosen and the request is still not answered.

**The whole-browser tunnel's path reads two settings, and no row is marked Default.** The default tunnel is `network.route.kind`, which Settings and the tunnel button's Browser-wide panel write; a tunnel's row has a switch and its place in
the person's order. A request with no tunnel of its own
goes through the default tunnel only while `network.tunnel.everywhere` is on, so `browserTunnelPath` reads both that and `network.route.kind` from `Snapshot.browserTunnel` (main sends them, and sends the list again when either changes) and draws
no tunnel until the browser is sent through one. With it on, the carrier is the row the kind names (the switched-on installed tunnel only for `integration`), and a carrier that is failing ends the path in "<name> is failing" with its arrow unlit.

**The Scores page has one PATH strip for the type, and it ends in no mark.** The providers are one group asked in order, and the path of a site is the same for
every site: it opens, the provider that is on judges it (every provider that is on, while mixing is on, the first that answers setting the level), and the address
shows the mark it gives. `scoresPath` in `path-model.ts` builds it from the rows and `Snapshot.scoreMix`. The page cannot know a site's level, so the strip ends in
the words "the mark it gives", and with no provider on in "only Orivon's own checks, up to Level 2" (Orivon checks Levels 1 and 2 itself; 3 and 4 need a provider); no site, level or count is ever drawn as a sample. The line "Blocked 3 requests" under a
provider's block list is not drawn: the browser counts what the lists cancelled for each page, never for each provider, so the row keeps the note main sends (how many
rules the list holds). The words of the legend of marks are shared with the Web3 Score card (`../shared/web3-level-legend.ts`), so the two cannot drift.

**The Nodes page chooses a code by its address, and draws that code's providers with the generic list's rows.** The chosen code is the `code` of
`/type/network-node?code=ETH_PRICE_0_1` (`router.ts`), so a code can be linked and Back returns to the one before; with none, or with one the page does not
list, it is the first listed. A press on a code moves the address with `navigate(path, true)`, which keeps the page's scroll place and the keyboard on the
pressed link (a code is a link, so it can be copied); below 900 px the chosen code stands under the list, so the page then brings it into view. Only the
chosen group's rows are made, through `typeList`'s `GroupLayout`, so every control and redraw rule of the generic list (the grip and Alt+arrows, the sheet
before the engine, `keepRows`, `remark`) is the same code and `remark` ignores a group it did not draw. What a code is called and what it serves are the
group's `title` and `serves`, sent by main from the standard module the code belongs to (`moduleWordsOf` in `page-rows.ts`); a code no module of the browser
holds (an installed one) is named by the code alone and says nothing of what it serves. The head of the chosen code reads "Ether price · ETH_PRICE_0_1" to
a reader, as the group's heading always did, with the dot hidden from the eye.

**The cards are scoped to `.rows.cards`.** `.rows` is also the class of the Libraries list, which keeps its own look, so the
raised-card rows (`type-frame.css`) apply only to a list that asks for them (`typeList` and the unavailable-accounts list); a rule meant for the type pages never
restyles another page's list.

**The Web3 mark stands beside the name, on the name's line.** `markCell` is drawn by the shared `integration-mark-view.ts` and is not redrawn here; the row puts
it in the line with the name (`.row-nameline`), so a long name wraps with its mark and the health dot keeps the right edge. `remark` replaces it in place,
so a mark that arrives after the draw does not redraw the row.

**The link-scheme path reads the scheme's choice, not a row.** `linkSchemePath` takes the choice from `IntegrationGroup.linkChoice` and says what the next link does: it asks, it opens in the integration that opens it, or it leaves for the system's app. Open through Orivon with no integration to carry it, or with the one Orivon turned off, is drawn as a miss. The three names are a copy of main's, held equal by a unit test.

**The Link schemes page sends a choice and draws what main holds.** There is no optimistic update: a choice goes out as `setLinkChoice` and the page is drawn again from the registry's answer, so a refused one returns to what main holds. Main sends no default, so "Default" is the choice the first built-in row of a scheme stands for (Open through Orivon for `bitcoin:`, whose payment sheet is built in, and Ask each time for the rest). The count on the index is the number of schemes, not of rows, since a person chooses per scheme. A row's own controls (Remove, Details, health) stay on the integration's page, which the opener's name links to.

**An integration's page draws its own title, and the link to its type stands in the line of the link back.** Like the Info page it has a hero, so `hasOwnTitle` leaves the section's heading out
above it. "All integrations of this kind" is a view's own link, which the section puts at the right end of the line that holds the link back (`PageView.crumb`), so the two stand on one line
and the page needs no knowledge of how the section lays out its top. It leads to Loading for the data-gathering rows and is left out for a type the page hides.

**The package an integration is part of is read with the packages the index draws.** `entry` does not say it, and the `packages` read already names each member by registry id, so the page asks
the shared feed (`ctx.packages`) when it asks for the detail, and draws again only when what the feed holds changed. The package's picture is asked for once, when the hero is drawn without it, and
put where the field stands when it arrives. An integration that no package lists has no chip and takes its colour from its own id.

**The cards stand in two columns that `EntrySection.column` names, and the wide one is a grid of two only when the page is wide.** The page's own width decides it (a container query), not the window's, because
the Settings sidebar and the page's padding take a third of a narrow window. Node runner and Set up stand under Health, Updates and Private windows under Used by, and the choice made for the integration and its daily limits span the wide column's full width, under the cards they belong to.

**The Web3 mark stands on a plate in the hero.** The mark is drawn for the page's surface and the hero is dark in both themes, and a sheet may place a mark but never restyle it
(`web3-marks-css.test.ts`), so the plate is a plain element in the page's own colour, not a rule on the mark.

**Loading states its rule and draws a ladder, with the controls the table had.** `views/loading.ts` writes the rule ("First that answers") and draws the PATH strip itself; the frame over it is `main.ts`'s as on every type page, and `loadingHeadOf` gives its count: the loaders a name can fall through, never the owner's default and never a record type nobody gathers yet. The steps are `shared/load-order-view.ts` and `load-order-rows.ts`, and the words they draw come from `load-order-model.ts`, which Settings > Web3 reads as well. The board draws a switch, and a row has three modes, so the mode is two controls: the switch is On or Off, and the Ask first toggle beside the name turns On into Ask while the step is on. The owner's default stays step 1 because the registry orders it with the loaders, yet it is no loader: it has no Ask first, never answers first, and the path leaves it out. An arrow with nowhere to go is a real `disabled` button (the layout audit refuses `aria-disabled` on a button that still takes a click), and the keyboard passes to the arrow beside it when the one it was on turns off. A drag does not scroll the page, so a move across a ladder taller than the window is made with the arrows or Alt+Up / Alt+Down.

**The Standards list is one table, and its row for a code reads the code from main.** `views/standards.ts` draws the PATH strip of the first code
the table shows (`standardPath` in `path-model.ts`), "How it decides", a card for each group of codes, the filter and the table; `standards-model.ts` holds
what has no DOM (the table from each code to its group, the filter, the sort, what the cards say) and `standards.css` its look. A row has no code of its own
to read the group from, so `page-rows.ts` sends `code` for a standard's row, the code its declaration defines or, for a built-in, the one its id carries
(`codeOfStandardId`); the table from code to group lives here and not in main because the groups are how this page lays codes out. An official code the table
lacks fails its test, and a code outside it falls in Other, so a standard an installed integration defines is listed, not lost. A code is a code and wears no
Web3 mark. The switch is the one every list has; the row's own page and its package's Info are reached from its code and its Package cell, and a code Orivon
turned off keeps the two-press Remove beside its switch, so a row that cannot be switched can still be taken away. The order is the group order and then the code
by code point, not `localeCompare`, so `WEB3_SCORE` stays before `WEB_FETCH`.

**The Search page writes Settings' values itself, and never through the registry's Make default.** The mode and each mode's engine are Settings' own
`search.mode`, `search.web3Engine` and `search.engine`, so the page reads and writes them through the `settings` request Settings' Search section sends
(`views/search-settings.ts`) and follows `settings.changed`: a choice made in Settings, or by the address bar's button, moves the page that is open, and the
other way round. The registry's `makeDefault` is not used because it also writes the mode, and choosing a Web2 engine while the bar searches the Web3 would
silently change what the bar does; here choosing an engine of one mode changes no other value. A value main refuses is said above the page and the page is
drawn again from what main holds, so a radio that was refused goes back.

**Main sends what a search row is, so the page copies no engine list.** A page imports only types from main, so the mode, the id Settings keeps and the address
a shipped or installed engine opens come on each search row as `search` (`searchFactsOf`, put on the page row by `pageList`). The words the page keeps of its
own (`CUSTOM_ENGINE_WORDS`, the example a typed search is shown with) are copies that a unit test holds equal to main's.

**The check of the person's own address is advice; main decides.** `customAddressProblem` says what is wrong while the address is typed (not https, no `%s`,
credentials, too long), and the page sends the address when the person is done, as Settings' field does. When main refuses it, the page says Settings' words for
that refusal and keeps what was typed. When the address is not usable, main searches with the first engine that is open, which the page does not second-guess.

**An engine's page, switch and Remove stand in a menu, because the radio and the Default chip fill the row.** The row is a native radio inside a label, so the
arrow keys and the whole of the row's width choose it, with the name, the Web3 mark and where it searches beside it. Make default is the radio itself, Turn off
and Remove (a site's engine only, taken on a second press, as a row of the other lists) are in the menu, and a row Orivon turned off shows Remove on the row.
An engine that is off cannot be chosen. The rows keep the classes the other lists' rows have, so what reads those rows reads these.

**The last search engine on in a mode cannot be turned off, so the PATH names a fallback only for a state the switch cannot reach.** Main refuses the change in
`setState` (`src/integrations/registry-edit.ts`: `last-web3-engine`, `last-web2-engine`), the one seam every request that switches a row goes through, because the address
bar always searches with one; the page says the refusal in words (`refusalWords`) and draws what main holds, so the row stays on. When the chosen engine of a mode is turned
off, the choice is read as the first engine still on (`chosenRow` in main, `engineRowOf` here) and Settings keeps what it held. A site's engine removed while it was the only one on,
or an engine Orivon turned off, can still leave a mode with none on: main then searches with nothing, and the PATH ends in a miss that says no engine of the mode is on.

**An integration's grants are drawn with the site-info popup's rows.** 'What it may do' and 'Uses from your browser' (`views/sections/grants.ts`,
`use-groups.ts`) build each grant and group with `../shared/grant-rows.ts`, as the popup does for a site: same icon, words, switch, and a chip for a
High or Severe group. A group the integration cannot do without is labelled Required; one its type could not be given, Off, with no switch main would refuse;
a turned-off integration shows each group and no switch. A switch sends `setUseGroup` for that group alone, and the page reads the integration
again after main answers, so a refused switch goes back. A code's chosen provider is under 'Chosen for this integration' (`chosen.ts`).

**A built-in is turned off, never removed.** A built-in row has a switch and a menu without Remove, and the domain's
`remove` refuses it, so no one can lock themselves out of the ecosystem from this page.

**The card of a protocol's scheme asks main, and presses only for the row it draws.** 'Links from other apps' (`views/sections/system-app.ts`) is drawn for each
protocol row in use on an integration's page, from what the `schemeApp` domain answers (`scheme-app-part.ts` keeps the last answer for each row, asks once for a
row it has none for, and asks again when the registry changed). The words are the page's (`scheme-app-words.ts`) and the facts main's: who opens the scheme's
links now, whether the computer opens them with Orivon, and why it cannot be asked (a run from source, an AppImage, a system with no way). A press sends the
row, never a scheme, so what main registers is read from the row's own declaration; a refusal or no answer leaves the card saying the change did not happen. The
card is left out in a private window, and for a row main says nothing may be done for.

**The Protocols page lists the schemes that share an identity above its groups, only where two or more are served.** `views/scheme-order.ts` draws one list for each identity the snapshot's `schemeOrder` names, in the person's order, with the grip, the drag and Alt+Up / Alt+Down the other ordered lists have; a move sends `moveClaim` with the row's id and key and the place counted among the other rows of that list. It is the generic list of the type with a lead (`typeList({ lead })`), so every scheme row keeps its controls. The words say the first of a list is the one taken at its word for that content (`scheme-order-model.ts`).

More rationale is in [`DESIGN.md`](DESIGN.md): the packages' places, the grant rows, removing a Library copy, and why a built-in is turned off and never removed.

**The section is mounted into Settings, and Settings owns the page.** `mountIntegrations(root, host)` draws once per visit to
the section and returns what undoes it (the listener on main's events, the arm timer, the view that was on show). It reads the
place from `host.rest()`, writes it with `host.go` and `host.replace`, hears back, forward and a link elsewhere in Settings
through `host.onRest`, and scrolls through `host.scrollToTop`; it never reads `location` or `window`, and a view that needs the
address asks its context (`address()`). Every address a link writes starts with the section's path (`section-path.ts`), so a link
can be copied and opened in a new tab. Settings draws one line for the section and nothing under it: the places are listed by the
index, the bare address's page, and every other place has a link back to it above its title. What the body gives Settings is
whether something needs the person (`host.attention`), for the dot on that one line; `Host` in `types.ts` is what it needs, so nothing here imports from Settings.
Settings also asks `attention.ts` (`watchAttention`: the same list read with nothing drawn, again after each change main announces), so the line carries the dot while another section is open; while the body is on show it reports for itself and the watch reads nothing, and the line keeps the body's last answer when it is left.
A move between the index and a place keeps the keyboard with the person: the row they opened is gone after the move, so the link back takes it,
and the link back they used is gone, so the row of the place they left takes it (the row of its type, for an integration's own page).

**The stylesheet applies inside the section's body only.** `style.css` and the Extensions type's files are written inside
`.integrations-body`, because Settings draws `.layout`, `.row-control` and `.muted` of its own. The container is the section's body
element, which takes the whole width of the content.


**A feature adds a line, not a branch.** A row in the index, a view for a type that needs more than the list, a
section on an integration's page and a view for Health or Loading are each one entry in `registry.ts`. A type whose rows
need more than a name, a state and a switch (Accounts, Crypto, Address lists) gets a `TYPE_VIEWS` line and keeps the
domain's commands; the types the page hides are the ones `TYPES` leaves out.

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

**The daily budget of a metered group is set where the integration is held.** The page of an integration lists the metered groups it
holds in 'Daily limits' (`views/sections/budgets.ts`): the words main made ("12,000 of 200,000 tokens used today", or "12,000 tokens used today
(no limit)", the calls refused) and a box that sets the budget. On the row of an integration the box is empty while
it has no limit and says "No limit" where a number would be; a cleared box is sent as no limit, and the row of any other holder never takes an empty box. The row and its box are the ones Settings draws for a site and the Uses page of the site-info popup draws under a site's metered group (`../shared/budget-row.ts`); a number that is not
a whole number inside the bounds main sent is never asked for, and the page reads the integration again after main answers, so the row
shows the budget main holds.

**A row is told apart from the others of its integration by its key.** One integration answers several codes,
namespaces or schemes, with one row each and one id, so the page names a row by both (`rowKey`), counts an integration
once in the index however many keys it answers, and moves a row only among the rows of its own key.

**The page is drawn from one read of the registry.** The index, the view and the dot on Settings' line are drawn together from the same
snapshot, and a change main announces fetches it again. A redraw replaces the nodes, so two things keep it from taking
something from the person: a press holds the redraws that arrive until the release (`../shared/press-hold.ts`), and every control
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

**A row Orivon turned off cannot be turned on from here.** A row that carries `turnedOff` (main's `revocationOf` dep of
the domain, the reason the revocation list gave) reads 'Turned off by Orivon: <reason>' in full strength, has no switch,
Default or Make default, and shows Remove on the row itself when it is installed and the window is normal. Main refuses
`setState` to on and `makeDefault` for it (`turned-off`), whatever a page asks.

**A private window lists what runs there and changes none of it for good.** The page then draws a banner saying
'Integrations are added, removed and allowed in a normal window.', the rows without Remove and no 'Add from a site...'.
Moves and switches still work and last until that window closes.

**An integration's page draws what main sends and decides nothing.** `entry` returns the whole detail (the words for its grants
and uses, its install verdict, who answers each code for it, the sites that use it), and the page asks again
whenever the registry changes, drawing the last one meanwhile. Its sections are lines in `ENTRY_SECTIONS`, each in a `column` and ordered by `order`;
a section that has nothing to say returns null. 'Uses from your browser' keeps which line has its list open in `views/sections/choosing.ts`, so a redraw does not close it; the
first choice is the browser's own and stores nothing.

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
whether anything opens, so a row that has recovered opens nothing. The amber dot (on the index's Health row and on Settings' line for the section) is lit exactly when Health has a card or a site that records this version of Orivon cannot read are kept for (`Snapshot.kept`, from main's list): each of those has a card of its own above the others, with the words main wrote and a button that sets the records aside after two presses (`setAsideKept`), which main answers with the copy of grants.json it made first; the page keeps that answer's line until the person leaves the view, as the card goes with the records. The first press adds main's `confirm` sentence under the card, and the line after the second says what could not be finished (`setAsideWords`). The copies stay listed under the cards (`Snapshot.copies`, `copyWords`). A private window lists the card and offers no button.

**Loading is the ladder of loaders.** Under the type frame (`loadingHeadOf` counts the loaders) it says 'First that answers', draws the PATH strip
of a name opened (`loadingPath`) and the ladder (`../shared/load-order-view.ts`; steps in `load-order-rows.ts`, words and counts in `load-order-model.ts`, look in
`loading.css`). The ladder is the registry's data-gathering rows, read from the page's snapshot (`registryTable`); each change, a mode (`setState`), a place
(`moveInList`) or a whole arrangement (`arrangeLoading`), goes to the integrations domain, which keeps the order. A loader is on or off by its switch and asks
first by a toggle; the HTTP row's switch waits for a second press. The owner's default loads nothing, so the count, the path and 'Answers first' leave it out.
`LoadingSettings` follows the two settings the notes depend on and writes none: Settings and the toolbar's Available networks change them too. A redraw waits for a drop. A record type no row gathers keeps a place, which main sends as a gap (`Snapshot.gaps`, with the rows in `loadSources`):
a 'No source yet' step with arrows and no switch, which moves like any other; a drop counts the steps as drawn and `listIndexFor` turns it into the
registry's count. 'Find one' sends `findSource` when `canFindSource`.

**The Payments list draws an unordered group as an ordered one.** The registry keeps the payment type's rows as an additive group, because a payment uses every
facilitator that is on; the person's order only ranks the routes they offer. The list therefore draws the group with a grip, a place number and Alt+Up /
Alt+Down, and the registry's `move` renumbers it as it does any other. Its rules are not rows: the page asks main for them (`paymentRules`), sends one
change at a time (`setPaymentRule`, a rule or `null` to clear it) and draws what main kept, so a rule main refused turns its switch back. A fee limit being
typed is kept by the view across a redraw. A private window runs no payment, so the registry lists no facilitator there: the list says payments are not available and draws neither facilitators nor rules.
