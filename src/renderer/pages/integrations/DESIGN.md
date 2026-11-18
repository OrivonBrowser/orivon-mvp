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

**A description and a homepage are text and a plain link.** The description is the site's own words: it is split into paragraphs and set as text, never read as markup.
The homepage and the origin are links only when they are plain `https` addresses with no credentials; anything else is shown as text.

**Settings' search gets its package rows from a watcher.** A section's rows are what Settings' search finds; a package's row exists only once main has said which
packages there are, so `integrations.rows` is read when searching and `watchPackages` (`packages-watch.ts`) fills it from the same `packages` read the shelf
uses, at start and after each change main announces. It keeps the last list when a read fails, so a search never loses a row for a read that failed.

**The router reads the one rule for a package's name.** `router.ts` imports `isPackageName` from `src/integrations/package-name.ts`, which is pure, so an address
with a name main would refuse is the index and not a page that asks about nothing.

**The Models page keeps its own state, because a sheet being filled in must outlive a redraw.** `ModelsPane` is made once and put back in the page each time the place is `/models`; it reads the `models` domain (`list`), follows `models.changed`, and draws again only the rows whose words changed (`diffRows` over each row's `signature`), so a connection whose health changes redraws its row and no other. A key is typed into a masked field, sent in `add` and cleared; no reply, row or banner holds it. The order is the registry's order of the rows that answer `LLM_0_1`: a move steps past the next connection of the person's, and the integrations that also answer keep their places (they are counted in one line and listed under Nodes). The page says when a spent plan is asked again, never when its limit lifts, because no service states that time. `models-model.ts` builds a row from known fields only, so a field a reply carried beyond them never reaches the page.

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

**The cards are scoped to `.rows.cards`.** `.rows` is also the class of the Libraries list and of the Models page's rows, which keep their own look, so the
raised-card rows (`type-frame.css`) apply only to a list that asks for them (`typeList` and the unavailable-accounts list); a rule meant for the type pages never
restyles another page's list.

**The Web3 mark stands beside the name, on the name's line.** `markCell` is drawn by the shared `integration-mark-view.ts` and is not redrawn here; the row puts
it in the line with the name (`.row-nameline`), so a long name wraps with its mark and the health dot keeps the right edge. `remark` replaces it in place,
so a mark that arrives after the draw does not redraw the row.

**The link-scheme path says "it asks you where to open it" only for the row named Ask each time.** A scheme can have two built-in rows (the browser's own sheet for
`bitcoin:` links and the row that asks), and only the second leaves the choice to the person, so the path reads the row's name, a copy of main's `ASK_EACH_TIME`
that a unit test holds equal.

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
or an engine Orivon turned off, can still leave a mode with none on: main then searches with the first engine Orivon ships, and the PATH names it (`FALLBACK_ENGINE`, a copy
of main's choice that a unit test holds equal) instead of saying nothing is on.
