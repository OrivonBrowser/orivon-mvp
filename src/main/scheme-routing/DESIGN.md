# Design notes: `src/main/scheme-routing/`

Why the code here has the shape it has. Read it only when changing a decision below; [`README.md`](README.md) is the map.

**A scheme set to the system's app is read from the registry on every link, and the later word wins.**
[`scheme-routing.ts`](scheme-routing.ts)'s `handsToSystem` asks `linkChoiceOf` for the entries as they are now, so changing the choice on the
Integrations page applies to the next link with no listener to forget. It answers false while `SchemeChoices` holds an app picked in the
running session, as that app is the active row the moment it is picked and the registry may not have said so yet. A private session has no
registry to record the app in, so it holds the app in memory and the later word there is the registry's: a choice made for the scheme
afterwards (the Link schemes page, which also tells `SchemeChoices` of a choice that changes no row, or any control that moves the scheme's
active row) ends what the memory holds for it.

**The system choice is the question answered in advance, so the person's press stands where the question stood.**
[`../sessions/external-links.ts`](../sessions/external-links.ts) asks the page's own press (`person.fresh`), spends it (`person.spend`) and only then
returns `true`, the hand-off the question's "Open with your system's app" already makes. The question's own gate lets a link through for a tab that has
never launched anything (`touched`), because a person is then looking at the answer; with the question gone that is a page's script on load
reaching the system's app. The press is spent by the link, so one press is one link; a `window.open` carries the press its opener already spent
(`byPerson`) instead of reading the tab's again, which the opener's spend has already cleared. With no press, or with no `person` dep at all,
the link gets the question, so a missing dep fails closed. The press is read before the gate waits for the built-in and the site's offer, because
a page's own server can hold that lookup open for as long as it likes, and a press made meanwhile is not the one the link was sent by. It speaks only
for the tab's own page (`person.pageOf`, and `ownPageOnly` for a window), as the browser keeps one mark of input for the whole tab and a frame of another
site would otherwise borrow the press the person made in the page around it.

**It comes after the built-in and the offer, never before.** A built-in that takes the scheme (the payment sheet of `bitcoin:`) and a site
that serves the scheme for its pages (`offered`) are asked first, as they are before the question, so setting `bitcoin:` to the system's
app does not hide an opener the person did not choose against.
