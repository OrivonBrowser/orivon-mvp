# `src/main/page-install/`: why the code has this shape

Read only when changing a decision here; [`README.md`](README.md) is the map.

**The sheet's answer is the consent, so nothing the page says changes what the sheet shows.** `buildSheetView` reads the plan and the files the
install fetched and checked, never the request. The page names an address, a hash and optionally a package id; the hash and the id are only
conditions the files must meet, and a call that does not meet them is `refused` before anything is drawn. A page therefore cannot add a row
to the sheet, hide one, or make the sheet say the package matches a hash it does not.

**Add and Update are what "Add from a site..." grants, not a second set of defaults.** The runner derives the answer by pressing the default
choices of the same question the panel would have asked (`addAnswer`), so a package a page added holds exactly what the same package would
have held from the typed address. A page-started install and a typed one cannot drift apart.

**The files are fetched before the sheet, and the sheet names the hash of the files it will add.** A sheet shown first and a fetch after it
would let a page swap the files between the two. The runner stages the bundle, checks its root against the hash the page named, runs every
check of an install, and only then asks; what is written afterwards is the staged bundle the sheet's hash line describes.

**The address and the hash are checked before anything of the profile is read.** A refusal that says the package is added already, or that its
name is held, tells a page what the browser holds, and a page may call as often as it has presses. So `stageForPage` reads the manifest, holds
it to the address's own root, stages the files and holds them to the hash first, and every refusal that depends on what is installed comes
after: a wrong hash reads the same on a bare profile and on one that holds the package. The root is the address's own content identifier because
a manifest reached through a feed, a key or a name is only what that name points to now, and an update would follow it.

**What the browser holds is never answered without the person seeing it.** The address and hash of a public package are anybody's to give, so a
right hash is no sign the page may learn what is added. A refusal that depends on what is held (`saysWhatIsHeld`) puts a notice to the person,
and the call ends only when it is closed, with `cancelled`, the answer a sheet turned away gives; it spends the press and counts against the site.

**"Verified publisher" is judged against the page that asked, never the address of the files.** A content address has no host, so its reversed
host is reserved and can never be a verified name. The only origin that can stand behind a package name here is the one that asked for it, and
only when the name is its own reversed host or under it (`isVerifiedName`). A package from a content address that no host stands behind shows
the address, shortened, as who offers it.

**An update is the next version of what a page asked for, and only for that page.** Each version of a package served from content is another
origin, so the rule that a name belongs to the origin that added it first cannot say who may move it on. The record of a page-started install
keeps who asked and the version; the page that asked may replace it and no other page may (`mayReplace`), and a page that asks for the same
address again does not take the record over (`PackageNames.keep` keeps the held `askedBy`). A page moves a package on, never back: a version
that sorts before the held one is refused. The old version is taken away after the person's yes and just before the new one is written. A
failure between the two cannot put the old version back; the install is refused and says so. What the person made of each row the old version
had (a switch left off, a lowered budget) is carried to the new one, so an update never turns on what they turned off, and the sheet's
"Nothing new to allow." stays true (an update also draws what changes in a held integration, the replaced key code first, and then does not say it); only a row that is new takes its default. The same holds for each row itself: whether it is on, its place in
their order, whether it is the default, its private window answer and the providers chosen for its integration (`registry-replace.ts`). The new
version is checked as if the old one were gone, so what only the old one holds refuses nothing, but a Crypto may not move an address a connected
site holds, as in an ordinary update. An extension the old version carried moves to the new one once the person has said yes, keeping its data,
and is asked about again when it asks for more.

**What the old version stored does not follow the package, and the sheet says so.** The new version is another origin, so it starts with empty
storage. An update's sheet names the Accounts whose keys rest in that storage and the integrations the new version leaves out, and takes a second
press when keys are lost. Carrying the storage over is not done: it would hand the stored phrases to new code on a press that grants nothing.

**Add answers only after the page has drawn, the keyboard has been quiet and the pointer has arrived on it; any earlier press starts it over.** The
guard counts from the page's report that it drew, not from the show, because a cold overlay page can take longer to load than the guard lasts and
a person cannot press what is not on screen. It is Chromium's protector for its install prompt: a press made before Add is armed restarts the
500 ms, so a person who clicks steadily from before the sheet draws never reaches an answer, and a click count above one (the later presses of a
double click) is ignored. Add is armed by the pointer or the keyboard focus arriving on it once the guard is over (`createPressGate`, shared
with the question panel and kept in main, the page only reporting where the pointer and the focus are), so a pointer left where Add will
appear arms nothing. A key typed in the sheet restarts the wait and takes the arrival back, and a held Enter never activates. The sheet moving
under the pointer (a resize of the window) starts it over, so a page that makes the window change under a click cannot land one on Add. A High
or Severe row, or a Web3 Score provider's warning, needs a second press, as the question panel's Add does, and one that comes within 500 ms of
the first is another first press: the panel has no such gap, and the sheet adds it because a double click is no second decision.

**The sheet draws the question's facts, and the person decides outside the install's turn.** `facts` are the lines the panel puts under its question
(a provider's warning, the Web3 Score, the tests that passed, the node's level, why a row is shown softer) in the same words and order, so the
sheet hides nothing the panel says. The answer takes as long as the person takes, so the sheet is asked with the install's turn given up
(`Turn.outside`), and a removal or another install of the profile does not wait for it. What was planned may then be out of date: the plan is
made again once the turn is back, and an install whose sheet no longer says what it would do (`shownOf`) is refused as `page-changed` and
never added; asking again shows the sheet as it is. Refusing is chosen over showing a second sheet because the person has already answered a
question that no longer exists.

**Dismissals are counted per site, and only the person's refusals count.** Cancel and Escape count; a page, a tab or a navigation ending the
ask does not, so a site cannot be silenced by a page that closes itself and cannot be nagged by a page that never gets an answer. A site is the
registrable domain of the asking origin (`../privacy/site-of.ts`, the rule cookies use), so `a.shop.example` and `b.shop.example` are one asker and
a page cannot start again under a new subdomain; an origin with no registrable domain (an address, `localhost`) counts by itself, port included. A content-addressed
origin (`<cid>.ipfs.orivon`) shares its suffix's count: a content identifier costs nothing to mint, so a count per origin would bound nothing
there, and the price is that turning away three pages served from IPFS silences the rest until the browser restarts. The count lives for the
session and keeps at most 1024 sites, the oldest forgotten first, so it is bounded.

**A call that showed nothing gives the press back.** The press is spent before the first wait, so two calls from one click cannot both ask.
A call refused before any sheet was drawn returns it, so a refusal never costs the person a click they meant for something else.

**Every refusal names its reason in the main log, and never to the page.** The page is told only `'refused'`, so that it learns nothing about
the person's browser from the wording (a private window, a turned-away origin and a missing press all read the same). A person reporting that
a store's Add did nothing, and the report that follows, find `[page-install] <origin>'s request was refused: <why>` in the log: no press, a
private window, no tab, a malformed address or hash, a turned-away or busy site, or the install's own refusal code and words (`page-hash-differs`,
`page-address-differs`, `page-package-differs`, `page-version-lower`, `page-changed`).
