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

**"Verified publisher" is judged against the page that asked, never the address of the files.** A content address has no host, so its reversed
host is reserved and can never be a verified name. The only origin that can stand behind a package name here is the one that asked for it, and
only when the name is its own reversed host or under it (`isVerifiedName`). A package from a content address that no host stands behind shows
the address, shortened, as who offers it.

**An update is the next version of what a page asked for, and only for that page.** Each version of a package served from content is another
origin, so the rule that a name belongs to the origin that added it first cannot say who may move it on. The record of a page-started install
keeps who asked and the version; the page that asked may replace it and no other page may (`mayReplace`). The old version is taken away after
the person's yes and just before the new one is written. A failure between the two cannot put the old version back; the install is refused
and says so. Optional rows the person had switched on in the old version are not carried over.

**Add answers only after the page has drawn, and again after the keyboard has been quiet, and again after a resize.** The guard counts from the
page's report that it drew, not from the show, because a cold overlay page can take longer to load than the guard lasts and a person cannot
press what is not on screen. A key typed in the sheet restarts the wait and a held Enter never activates. The sheet moving under the pointer
(a resize of the window) starts it over, so a page that makes the window change under a click cannot land one on Add. A High or Severe row
needs a second press, as the question panel's Add does. The delay is 500 ms.

**Dismissals are counted per origin, and only the person's refusals count.** Cancel and Escape count; a page, a tab or a navigation ending the
ask does not, so an origin cannot be silenced by a page that closes itself and cannot be nagged by a page that never gets an answer. The count
lives for the session and keeps at most 1024 origins, the oldest forgotten first, so it is bounded.

**A call that showed nothing gives the press back.** The press is spent before the first wait, so two calls from one click cannot both ask.
A call refused before any sheet was drawn returns it, so a refusal never costs the person a click they meant for something else.

**Every refusal names its reason in the main log, and never to the page.** The page is told only `'refused'`, so that it learns nothing about
the person's browser from the wording (a private window, a turned-away origin and a missing press all read the same). A person reporting that
a store's Add did nothing, and the report that follows, find `[page-install] <origin>'s request was refused: <why>` in the log: no press, a
private window, no tab, a malformed address or hash, a turned-away or busy origin, or the install's own refusal code and words.
