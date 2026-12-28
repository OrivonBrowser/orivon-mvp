# ADR-0234: A page may ask the browser to add a package, and the person's answer in the browser's own sheet is the consent

- **Status:** proposed (draft)
- **Date:** 2026-11-17
- **Type:** architecture (contracts) / security
- **Decided by:** owner (that a page needs a call to ask for an install, "very inspired from Chromium Extensions installer prompt");
  AI recommendation for the rules below, which are *provisional*
- **Builds on:** [ADR-0235-a-site-may-see-installed-integrations](ADR-0235-a-site-may-see-installed-integrations.md) (the namespace
  `orivon.integrations` this adds a second member to)

This is a new ADR and not an extension of the one before it: that one decides what a page may *read*; this one decides what a page may
*start*, which has a different consent, a different refusal and a surface of its own.

## Decision

`orivon.integrations.install({ address, sha256, package? })` resolves to `'installed' | 'updated' | 'cancelled' | 'refused'` and
takes no grant: what the person adds is decided by the sheet the browser draws, not by a right the page holds. `address` is an immutable
bundle address (`ipfs://<cid>` or `bzz://<reference>` with no path), `sha256` is the bundle's root hash as the install computes it
(`sha256:<hex>`), and `package`, when given, must be the manifest's `id`. Main decides everything and trusts none of it:

- **A fresh press only.** The call must come from a click or key press the browser process saw in that tab, recent and unspent
  (the record the pop-up blocker keeps). It is read and spent before the first wait, and given back when nothing was shown.
  Escape, a modifier alone, a function key and a key held with Control, Alt or Meta are not a press, and a touch counts when it is lifted.
- **One sheet in a tab,** a second call is `refused` at once. **None in a private window.** **After three dismissals by one site in a
  session** (Cancel or Escape, on the sheet, a notice or an extension's question; a page or tab ending the ask is not counted), its calls are `refused` silently until restart. A site is the
  registrable domain of the asking origin; an origin with none counts by itself.
- **The same fetch and checks as "Add from a site...".** The manifest must have been read at the address's own content identifier, the
  files are staged, their root hash must equal `sha256` and the package must be `package`, else the call is `refused` and no sheet is shown;
  the address and the hash are checked before anything of what is installed is read, so a wrong hash is refused alike whether or not the
  package is held. With the right hash, what the browser holds (the package is added already, its name is another's, the version is older)
  is said to the person in a notice, and the call answers `cancelled` when they close it, counted as a dismissal. Every check of an install then runs, and the sheet is the question. The person answers outside the install's turn; the
  plan is made again afterwards and an install whose sheet no longer says what it would do is `refused`.
- **The package-name rules hold.** A name belongs to the first origin that added it, and `orivon.` names are the browser's. Because each
  version served from content is another origin, a page-started install records who asked and the version beside the name, and the page that
  asked for the version held may replace it and no other page may, nor take the record over by asking for the same address. A page moves a
  package on to a later version and never back.
- **The sheet** is the browser's own overlay under the address bar. Add: `Add "<name>" to Orivon?`, the package's picture or letter tile,
  `<publisher or origin> · Verified publisher` only when the package name is the asking https origin's own reversed host or under it,
  the Web3 Score mark of the address, `Package <id> · version <v> · <n> integrations`, "It can:" with a row for each kind of
  integration and each grant or code it uses (the words, glyph and risk chip of the site's popup), `Asked by <origin>`, and the line
  `The package matches the hash the page gave: <short sha256>`. Update: `Update "<name>"?`, `<old> -> <new>`, "It can now also:" with only
  what the new version adds, or "Nothing new to allow.". Under the heading, the facts of the question "Add from a site..." asks (a
  provider's warning, the Web3 Score, the tests that passed, the node's level). Buttons Cancel and Add or Update. Add is guarded as
  Chromium guards its install prompt: it answers about 500 ms after the sheet's page has drawn and the keyboard in it has been quiet, once
  the pointer or the keyboard focus has arrived on it after that; every press made before it is armed, or while the window is resized,
  starts the wait over, and a click count above one is ignored. A package with a High or Severe row, or one a provider warns about,
  needs a second press, 500 ms to 1.5 s after the first.
- **The bubble.** After an install or update a bubble at the toolbar says `<name> was added` or `was updated`, with Open (the package's
  own page when it has one, else its page among the integrations) and Manage. It goes after six seconds, not while the pointer is on it,
  and on Escape.

## Context

Installs came only from the site-info popup's "Add to browser", Settings' "Add from a site..." and catalogue candidates, so a store or a
site that offers integrations could only send the person somewhere to do it. The owner asked for a call on the browser's core with the
behaviour of Chromium's extension installer prompt: a page may ask, the browser shows what is asked, and the person decides.

## Alternatives considered

- **A grant the page asks for first.** A question before the question, for a call that already ends in the person's own choice: two
  prompts for one decision, and the first would show nothing of the package. Lost on that.
- **Trust the page's description and show it.** A page that names the title, the picture and the rights could show one thing and add
  another. Lost: the sheet reads the files the browser fetched and checked, and the page only names conditions the files must meet.
- **Show the sheet first, fetch after Add.** The files could change between the two. Lost: the sheet names the hash of the staged files
  and what is written is that staged bundle.
- **Let any page replace a package whose name it names.** A page could take a name by naming it. Lost: the name belongs to the first
  origin, and the page that asked for the version held is the only other that may move it on.
- **A timed guard from the sheet's show.** An overlay page loads cold, so the guard could end before anything is on screen. Lost: it
  counts from the page's report that it drew.
- **A fixed delay with no arrival and no restart.** A person who clicks steadily from before the sheet draws, or whose pointer rests where Add
  appears, outlasts any delay. Lost: Add also needs the pointer or the focus to arrive on it after the delay, and every early press starts it over.
- **Hold the install's turn while the sheet is up.** A removal or another install of the profile would wait for as long as the person takes.
  Lost: the sheet is asked outside the turn and the plan is made again under it.
- **Count every end of a sheet as a dismissal.** A page that closes itself could silence another origin's calls, or a tab switch could.
  Lost: only the person's Cancel and Escape count.

## Reasoning

The consent that matters is the person's reading of what a package can do and pressing Add, so everything that makes that reading fair
is in the browser: what the sheet says comes from the checked files, what the person presses is the browser's overlay, and what the
page may do before is limited to a press of its own, once, with a limit on how often it may ask. The delay is the one Chromium puts on
its own prompt against click-jacking. Reusing the install's own plan, fetch and checks means a package added from a page holds exactly
what the same package would from the typed address, and there is one place to change either.

## Consequences

- One member is added to `orivon.integrations`, one contracts type pair (`InstallRequest`, `InstallOutcome`), one control method, one
  preload member and one broker interface (`InstallHost`). Every app written for Orivon sees them as optional members.
- The package-name record gains `askedBy` and `version`, and an install gains a way to replace a version held by another origin.
- A failure after the old version is taken away cannot put it back: the install is refused and says so. An update keeps what the person made
  of each row the old version had (a switch left off, a lowered budget); only a row that is new takes its default.
- A person who takes long to decide may find the install refused (`page-changed`) when what it would do changed meanwhile, and asks again.
- Content addresses cost nothing to mint, so their dismissals are counted under their suffix and not each one's own.
- *Provisional:* the 500 ms between the two presses of a button that needs two, and refusing (rather than asking again) an install whose plan
  changed while the sheet was open, are the build's choices; the owner may set another gap or prefer a second sheet.
- "Verified publisher" is never shown for a package at a content address; a store that wants it names the package under its own domain.
- Release items: an ADR number, the changelog lines and `### Changed for apps` (`orivon.integrations.install`), a decision-log row, the
  catalogue rows (`install-*`), and the four threat rows of the security model.

## Reversibility

- **Cost to reverse:** expensive once a store relies on the call; cheap before. Removing a member of the contract costs every app that
  calls it.
- **What would make us revisit:** a page found to place a click under the sheet inside the delay; a store that needs to install without
  the person present (which this refuses by design); or a need to install without a press at the sheet that the arrival rule makes awkward (a keyboard-only person must Tab to Add).
