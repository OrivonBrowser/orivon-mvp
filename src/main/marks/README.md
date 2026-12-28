# `src/main/marks/`: the `<orivon-mark>` elements of the pages in the tabs, and the Web3 Score card

**What lives here.** What the shell decides for the elements a page writes as `<orivon-mark of="...">` (the contract is
[`../../contracts/mark.ts`](../../contracts/mark.ts)): which subject each names, what each shows, how many it may look up, and
the card a person's press opens. The page-side half is [`../../preload/mark-watch.ts`](../../preload/mark-watch.ts); the
lookup is [`../browsing/page-score-lookup.ts`](../browsing/page-score-lookup.ts)'s `markFor`, the one `websiteScore` uses.

The folder also holds what the Web3 Score is, for someone who has not met it: the card the address bar's shield opens on a new tab,
where there is no site to score, and every Web mark (Web2, Web2.5, Web3, Web?, Unprotected) opens on a site. The card replies to a
show with the level the mark's site is at (`thisSiteOf`), which the page marks as "This site"; `thisSiteOf` also carries
`unprotected`, taken only on Level 1, which the card shows as the red mark on the Level 1 row. A site's own score is the site-info
popup's Web3 Score page ([`../permissions/`](../permissions/)).

| File | Job |
|---|---|
| `mark-display.ts` | pure: the draw for an element, the standard result a granted page may read, the words of the tooltip and the card |
| `mark-documents.ts` | per tab: the elements of its current document, the lookups they cause and the bounds on them (the grant and the person's switch on Web3 Score gate every lookup, 64 distinct subjects a document, one lookup for a repeated subject), and a press's outcome |
| `mark-ipc.ts` | the one listener for the watcher's channel, with its sender, frame, origin and rate checks, and the send that checks the page has not moved |
| `install-marks.ts` | the installer `../shell/shell-installers.ts` runs at start: the channel, the grant and provider changes that draw again, and the card a press opens |
| `mark-card-overlay.ts` | the card as an overlay, anchored under the address pill where a page cannot draw |
| `mark-pulse.ts` | what the Web3 Score card asks of the tab in front: whether it has marks, and to pulse them, so the person can tell the browser's marks from a page's drawings |
| `web3-score-overlay.ts` | the Web3 Score card as an overlay: it answers its two requests, open the score provider setting and open the page that explains scores |
| `web3-score-help.ts` | where the "?" marks of the shield and the card's "How scores work" lead: a tab at `docs.orivonstack.eth/docs/using/web3-score`, opened as the address bar opens that name; it is also the site-info popup's Web3 Score page |

The marks' card's page is [`../../renderer/overlay/mark-card/`](../../renderer/overlay/mark-card/) and the Web3 Score card's is
[`../../renderer/overlay/web3-score/`](../../renderer/overlay/web3-score/).

**Tied to Electron.** `install-marks.ts` imports `ipcMain`, `mark-ipc.ts` and `mark-pulse.ts` need its types; the rest does not
(`web3-score-overlay.ts` and `web3-score-help.ts` need only the overlay types and the window's tabs).
The decisions in `mark-display.ts` and `mark-documents.ts` survive a change of shell.

**What it depends on.** [`../browsing/`](../browsing/) (the lookup's answer type, and `omnibox.ts`, to make the help address a URL),
[`../overlays/`](../overlays/) (`overlay-types.ts`), [`../dev/`](../dev/) (`eth-resolver.ts`),
[`../shell/`](../shell/) (`ShellInstaller`, `WindowRegistry`, `crossingAnchor`), [`../site-settings/`](../site-settings/)
(`sitePopups`, the browser's own record of the person's input), the broker's
`trust.requireScoreGrant` and `use.standardOff`, and [`../../trust/`](../../trust/) (`mark-draw.ts`, `mark-card.ts`, `provider-look.ts`).

**What it must never import.** The renderer, or a page's own words: a subject is looked up and shown, never executed, and
nothing a page sends beyond which element it means reaches a draw. `web3-score-overlay.ts` and `web3-score-help.ts` import nothing
from the shell: the shell lists the card (`overlays/overlays.ts`, `shell/press-stamps.ts`), not the other way round.

**Owner stream.** `shell`.

## Design notes

**A mark is neutral for a reason only the report hears.** Every neutral mark draws the same Web?, answers the same
`{ graded: 'unscored' }` and fires the same event, whether no provider is on, the subject names nothing, nothing judged it,
a judged level does not count at the address named, or a bound was reached. A page that could tell the reasons apart could
probe the person's settings and the names that resolve. The reason is kept for the log line `[marks] <origin>: N marks: ...`
and for the card, which is the person's. The one addition is `warned: true`, on a graded verdict whose element draws the red "!"
(`warnedOf` in `mark-display.ts` is the one definition of the "!"). A Web? element draws the "!" for a warning too, but its
result never carries `warned`: a warning comes only from a provider that judged the subject, so on a Web? it can only mean a
judged level not counted at the address named, and a granted page could use that to probe the person's name resolution and
routing through names it chooses. Every neutral reason, a warned Web? included, still answers `{ graded: 'unscored' }`.

**An element without the grant asks nothing.** The grant is read when a subject arrives and again when a draw is made, and a
grant given or taken draws every element of the origin again. Without it the element draws the neutral Web? with the tooltip
"no Web3 Score provider has judged this", names no provider, and fires no event, so the drawing cannot be used to learn
which provider the person chose.

**The page's `mark` attribute is not sent.** It is honoured only when the resolution yields exactly that mark, and then the
element draws what it would have drawn anyway, so main never needs it. What crosses the channel is which element, which
subject and which size.

**The card is anchored at the address pill, not at the page's element.** Main knows where the pill is and never where the page
put the element, and a card that started at the page's rectangle could be copied by the page. A press counts only while the
browser's own record of the person's input in that tab is fresh and unspent, and it spends it, so one click opens one card
and cannot also be a click the page uses to open a window.

**A document is named by a token main makes at the watcher's hello.** Main checks it on every message and the watcher checks
it on every draw, so a draw meant for the document a page navigated away from is dropped by the document that replaced it.
