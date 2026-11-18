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
