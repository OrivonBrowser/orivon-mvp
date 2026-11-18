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

**A card wears the Web3 mark of its weakest integration, and the index follows it.** Main works the mark out from the verdicts the rows wear (`levelMark` of a package), so
the card, the Info page's hero and the rows of the section never disagree; the page only draws it, with the painter every row uses. The cover and the hero are dark in both
themes, and a stylesheet may place a mark but never recolour it (`web3-marks.css`), so in the light theme the mark stands on a light plate (`card-mark.css`) and in the dark one on
the cover. The index skips a redraw for a verdict that lands (its tiles show no row's mark), but a card does show one, so `remark` there reads the cards again: when only marks
changed (`PackagesFeed.marksOnly`) the new marks are shown on the cards that stand (`Shelf.showMarks`), because verdicts land one after another while the page opens and a card
drawn again under the pointer would cut a press; any other change draws the index again. A new mark does not drop the picture the feed holds for its package. The list of every
package has no `remark` and is drawn again for every announcement, which reads the cards as well.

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
