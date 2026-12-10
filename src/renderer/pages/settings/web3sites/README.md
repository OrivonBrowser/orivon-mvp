# `src/renderer/pages/settings/web3sites/`: the Web3sites section's lists and their state

**What lives here.** `web3sites-model.ts` holds the decisions (which list a site is in, the order, the words a row, its
tunnel and its stored files are told in), `kept-records-words.ts` the words of an armed Delete about the records of a site this version cannot read, `data-transfer-words.ts` the words of an export and an import, `web3sites-part.ts` the state (what main listed, which rows are open, which
switch waits for main's answer), `web3sites-view.ts` the lists and their rows, and `web3sites-panel.ts` the panel a row
opens onto, with `web3sites-published.ts` drawing the folders a site published and what its pinning service holds of each, in the words of `web3sites-published-words.ts`. `web3sites.css` is the look. The section's rows are in [`../sections/apps.ts`](../sections/apps.ts); the
section keeps the id `apps`, so its address does not change.

**Tied to Electron, entirely.** A sandboxed page; it reaches main only through the internal bridge.

**What it depends on.** `../model.ts`, `../settings-parts.ts`, `../state.ts`, [`../passwords/passwords-model.ts`](../passwords/passwords-model.ts)
(the letter mark of a site), [`../../shared/`](../../shared/) and, for pure string work, [`../../../../protocols/builtin.ts`](../../../../protocols/builtin.ts).

**What it must never import.** `electron`, or a value from [`../../../../main/`](../../../../main/).

**Owner stream.** `shell`.

## Design notes

**State never touches the DOM and the view never calls the bridge.** The two lists are drawn again with the whole page;
which rows are open is held in the part, so a redraw leaves an open row open.

**One list, two views.** Main lists every site once. A site whose bundle is kept on this computer is in "Kept offline",
every other in "Using permissions"; a site in neither case has no row.

**A switch is held while its request is under way**, and the list is read again after, so the page never shows a
permission main no longer has. A change made elsewhere arrives as `apps.changed` and is read the same way.

**The daily limits of a site are read with the list and set through main.** A site's panel lists the metered groups it holds under 'Daily
limits': today's use against the budget, the calls refused, and a box the row of `../../shared/budget-row.ts` draws. The use of the day is
not pushed; the list is read again when a panel is opened and after a change, so the row shows what main holds. A change is held
while it is under way, like a switch, and a refusal is remembered until the next try.

**What a site spends through an integration is one more line of the same list.** A site that holds a group an installed integration answers may
spend a metered group through it (an AI model, say), so its panel lists that line after its own, worded "<metered group> through <the
integration's installed name>", with the day's use the site made through it against the figure it is held to. A figure nobody set is the
share it is held to, and the line says so in a muted note (`BudgetRow.note`, from main) rather than showing the share as the person's own
number. The box has no empty state, since a site spending through an integration is always held to a number. The line is keyed by the code,
the group and `through` (`throughKey`), and Set sends `setBudgetThrough`, so a request for the line can never be mistaken for the site's
own row of the same group. The page never learns the integration's id: main names the line, and the request names the metered group only.

**Text goes in as text.** A site's name and the words for what it asked for come from the site and are never markup.

**The panel is where a site's actions live.** A control for one site is added in `web3sites-panel.ts`, below the stored
line, not in the row.

**Delete asks twice, and not while the site is open.** The first press arms it for four seconds (`ARM_MS`; the page does
not redraw while a button waits for its second press); the second sends the request. The armed line says first, for every site, in one fixed sentence that
names no service, that what integrations keep for the site goes with it too, lasting addresses included, which can then never be updated again (`armedDeleteWords`). A site that added integrations to the
browser, or carries an extension, shows one row for each under the armed button, each with a box that starts unticked: what
is not ticked stays in the browser, and the request names the ticked ones. Records of the site that this version of Orivon cannot read are one more row (`KEPT_RECORDS_ID`),
ticked at first (`firstTicked`) because a kept record counts as an integration of its site: a Delete that leaves it ticked sets them aside with a copy of the file (`keptRecordsWords` says so under the rows, and when a record names another site too, that setting it aside ends what that site's integrations were given as well: `SiteDataStatus.alsoFor`), and one that unticks it leaves them as written. The ticks are held in the part, not the DOM, so a
redraw keeps them, and the wait is longer (`ARM_CHOICES_MS`) and starts over at each tick, so the rows can be read before the
second press; a press made before the status arrived gets the longer wait once it brings rows. The libraries the site added are no
row, since a library can be neither kept nor removed alone: the armed line names them when the site listed no integration or
extension (`armedDeleteWords`), and under the rows a line (`libraryWords`) says whether they go too, which they do once every integration listed
is ticked, or stay while one does. The request carries the ids of the libraries it showed when they go (`removalOf`, `libraries`), and main
releases only those it finds the site holds. The line after the Delete names what
was removed from the browser, the libraries of the site among it when no integration listed stays (every one was ticked, or it listed
none). A delete that did not finish says which parts a second delete can retry (`failed`, with Try again) and tells the rest in the
words main sends (`later`), which are never copied here. When the site has left the list all the same, the words go to the list: the panel they
were for is gone. Whether a tab of the site is open
is asked when a panel opens, and main checks again at the delete, so a tab opened since is refused there and the panel
then shows the note. After a delete the row leaves the list and the list says what was removed.

**Export saves one archive and says what is in it.** The button asks main, which opens the save dialog in the window of
the page; a cancel changes nothing and says nothing. The line under the actions then names the file and, when browser
storage was left out, why (a tab open, a worker still running, shared storage or a site too large). Whether storage is
left out is main's call at the moment of the export, never this page's earlier reading, so the line is always the truth.
