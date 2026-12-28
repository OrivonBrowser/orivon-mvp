# ADR-0209: A Web3 Score provider judges single integrations and defines its own marks

- **Status:** accepted
- **Date:** 2026-11-05
- **Type:** product
- **Decided by:** owner (providers judge single integrations, every integration the same way, built-in or not; providers
  customise how the marks look and add marks); AI recommendation for the exact forms below
- **Amends:** [ADR-0054](ADR-0054-a-web3-score-provider-is-any-address-asked-by-hash-bucket.md) (the subjects a provider
  files evaluations under, and the files a client fetches)

## Decision

A Web3 Score provider may file evaluations under a fourth subject, `integration`, at `P/integration/<bucket>.json`. It is on
the website scale, 1 to 4 with privacy at 4, so a level groups into Web2, Web2.5 and Web3 as a website's does. A client
reads its level, summary, version, evidence, warnings, Security level and mark, and no names, operations or connections: an
integration is pinned content, not a name. Warnings and the Security level mix as a website's do (the union of the
warnings, the lowest level).

An integration is filed under the identifier of what runs, not of the site that offers it:

- `integration:<64 hex of its site's bundle hash>#<declaration id>` for an integration installed with its site's bundle pinned;
- `sha256:<64 hex>` of its own file for a library or an extension, and for a component or a standard installed with no
  bundle pinned (one with a bundle pinned is filed by the bundle, as the other integrations of its site are);
- `integration:decl:<64 hex>`, the SHA-256 of its declaration, for an integration that is only data (a score provider, a
  catalogue, a search: no file of its own), even when its site's bundle was pinned: a declaration is all of its
  content, so it names it exactly, and the identifier does not depend on what else the install held. The declaration is the one
  Orivon's manifest reader returns for the type (only the keys the type defines, values as read), written with the keys of every
  object in UTF-16 code-unit order and no white space;
- no identifier for a link scheme with no bundle pinned: its declaration does not name the site its links go to;
- `integration:builtin:<name>` for an integration Orivon ships, where `<name>` is the name of its row, with the letters of a
  standard's row (`builtin:std-<CODE>`, an upper-case code) written in lower case. *Provisional*: it
  holds until Orivon's built-in integrations are published as packages beside the others, and they are then identified by
  bundle hash like any other. Nothing else about a built-in differs: subject, scale, marks and how the verdict is shown make
  no exception for it.

A provider may publish one more optional whole file, `P/marks.json`, modelled on `filters.json`: at most 16 marks, each
`{ id, label, tone, ink: { light, dark }, icon?, note?, restyles? }`. An evaluation of a website or an integration may name
one of the provider's marks in `mark`. Every value is typed and written back by the client: colours are `#rrggbb`, a label is
at most 12 characters of plain text with no control, bidirectional or zero-width character, an icon is one SVG path of at
most 1 KiB in a closed command grammar with bounded numbers on a 24 by 24 view box, and nothing is CSS, markup or an
address. A new mark's label may not be or contain a word the client draws itself (`web2`, `web2.5`, `web3`, `web?`,
`unprotected`, `warning`, an exclamation mark) after compatibility folding, unless the mark restyles that graded mark. Ink
that does not reach 4.5:1 on the mark's 13% plate in both themes leaves the mark in the file: a restyle then keeps the client's own look for its grade, and an added mark is not drawn.

A client always draws the graded mark the level gives, in the provider's restyle of that grade when the file has one that
reads. A mark an evaluation names that is not a restyle is drawn beside it, never in its place. A restyle never dresses a
verdict of another grade. Web?, Unprotected and the red "!" are the client's and never restyled or added. A mark changes no
level, shield colour, cap or unlock. A file that breaks the standard is rejected whole, and the last good set stays.

## Context

A verdict for the site that offers an integration is a verdict for every integration of that site, and changes at every update
of the site; the one bundle a site pins is shared. The owner asked for a Web3 Scorer such as Attila to evaluate single
integration packages, and for providers to customise the Web3 Score marks and add new ones. Nothing in the format sanitised a
provider's strings beyond their length, and the internal pages run with inline styles allowed, so a provider-supplied style
string would run.

## Alternatives considered

- **Keep the site bundle as the only unit.** Rejected: one verdict for every integration of a site cannot say that one of them
  is good and another drains wallets.
- **The connection scale (1 to 3) for an integration.** Rejected: a top rating could then never mean Web3, and a second
  mapping from level to grade would have to be kept beside the website one.
- **The declaration's hash as the identifier.** Rejected: it does not cover the code the declaration points at. The bundle
  hash and the declaration id together name both.
- **A provider sends CSS, SVG or an image for its marks.** Rejected: the internal pages allow inline styles and data images,
  so any such string is script-adjacent. Typed values written back by the client leave nothing to run.
- **A provider's mark replaces the graded mark.** Rejected: a provider could then draw a Level 1 verdict as Web3. The level
  decides the grade; a mark beside it, or a restyle of the same grade, is all a provider can add.
- **Taking any valid colour as given.** Rejected: ink that cannot be read on its plate hides the very word the mark is for.

## Reasoning

Every addition is optional in version 1, and a reader ignores what it does not know, so an older client and a newer provider
(or the reverse) keep working. The unit that a verdict names is the thing a person decides to install. The two ways to
spoof a trust mark are to word one like Orivon's and to draw one like it. The format closes the first without a rule about who
may publish: reserved words read through lookalike letters and separators, and a grade that only the level chooses. It does
not close the second: an icon's shape and tone are not checked, so the plate that is only ever a tint (never the solid red of
Unprotected) and a client that shows a provider's marks with the provider's name are the defence.

## Consequences

- `docs/architecture/web3-score-provider.md` gains the subject, the identifiers, `marks.json` and the evaluation's `mark`.
- A lookup per integration discloses its bucket to the provider; `marks.json` is one fixed file for everyone and names no
  site. A client that asks about every installed integration at once discloses a larger pattern than one that asks about the
  integration in view.
- Every integration has an identifier, but one whose declaration changes in any way has another one: a data-only integration
  is filed by its whole declaration, so a provider's verdict does not outlive an edit to it.
- The 4.5:1 rule measures on the plate over the darkest light surface, `#e4e4eb`, and the lightest dark one, `#35294b`, at
  the plate's tint at rest and at the stronger one under the pointer: a mark that reads there reads on every surface it is
  drawn on, in both states. Orivon's own graded inks were darkened (same tones) so they
  reach the same ratio, and a test holds them to it on every surface.
- A client resolves, in main and once per verdict, which marks draw it (the provider's restyle of the grade shown, and the
  mark the evaluation names), and hands the surfaces only typed values, read again at each process boundary. Every surface
  that draws one names the provider. A mark never feeds the usage report's site class.
- A label is read against Unicode's table of characters that look alike (UTS #39, `confusables.txt`, Unicode License v3,
  vendored as `src/protocols/resolution/confusables.json` by `scripts/data/gen-confusables.mjs`) in place of a hand-picked list, and every
  free-text field a provider sends (its name, an evaluation's name, version, summary, part names and notes) is plain text.
  The vendored table is updated by hand when Unicode publishes a version. The table maps one character to one, so the
  reading also folds the pairs of characters that draw as one letter ("vv" for "w", "rn" for "m") and the punctuation
  that draws one, on the label and on the reserved words alike; the pairs are those in common use and the list is not closed.
- A provider's own name, which credits its verdicts and marks, is shown with "(as it names itself)" after it when it holds
  Orivon's name or reads as the name of another provider the person has on, so a provider cannot be credited as the browser
  or as another provider.
- An icon path's bound is on the form the client writes back, which is the form every later read sees.
- A provider's authoring tool must learn the subject, the identifier forms, warnings, security and `marks.json` before it can
  publish them.

## Reversibility

- **Cost to reverse:** cheap while no provider publishes them; moderate after. Every field is additive and an older reader
  skips it, but a provider that has published marks would see them stop being drawn.
- **What would make us revisit:** a provider needing a shape a closed path grammar cannot give (a second path, a gradient),
  or the built-in integrations being published as packages, which retires the provisional built-in form.
