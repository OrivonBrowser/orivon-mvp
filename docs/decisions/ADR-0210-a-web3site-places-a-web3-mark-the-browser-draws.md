# ADR-0210: A Web3site places a Web3 mark the browser draws

- **Status:** accepted
- **Date:** 2026-11-05
- **Type:** security
- **Decided by:** owner (a Web3site may place a Web3 mark in its own HTML; the page's `trust.score` grant gates it; a
  granted page can read the result, in one fixed shape; Orivon keeps no display rule of its own, the providers decide
  what a mark shows; a mark the resolution does not yield is never drawn because it was asked for); AI recommendation
  for the mechanism, the bounds and the exact forms below
- **Amends:** [ADR-0058](ADR-0058-a-page-asks-the-chosen-web3-score-provider-through-a-declared-grant.md) (the grant
  also covers an element, so markup alone triggers lookups),
  [ADR-0006](ADR-0006-trust-indicator-from-observed-behaviour.md) (a mark is also placed by a page, about another
  subject)

## Decision

A Web3site writes `<orivon-mark of="...">` where it wants a Web3 mark. The browser draws the mark there, asks the
person's Web3 Score providers what to show for the subject `of` names, and draws what the lead provider resolves. The
contract is `src/contracts/mark.ts`, specified in `docs/architecture/capability-api.md`. The fifteen questions this
raised are decided as follows.

1. **Mechanism.** The browser's ordinary-tab preload, in its isolated world, finds the element and draws into a closed
   shadow root on a `<span>` it creates inside it. The element stays a plain unknown tag: `customElements` is `null` in
   the isolated world, so it cannot be defined there. The root is never on the page's own element, which a page can have
   registered as a custom element first (then `ElementInternals.shadowRoot` returns the root, and the page can read and
   alter it) or pre-filled with a declarative closed root (which `attachShadow` adopts without an error). A user-origin
   `!important` sheet fixes `display`, `filter`, `opacity`, `transform`,
   `scale`, `rotate`, `translate`, `clip-path`, `mask-image`, `mix-blend-mode`, `visibility`, `content-visibility`,
   `pointer-events` and `zoom` on the element and the span. It also stops the page's inherited text properties at the
   span, which the closed root below it inherits from: the span is reset with `all: initial`, and then set to the
   browser's values for `font-family` (the generic keywords `system-ui, sans-serif`, which an `@font-face` cannot
   redefine as it can a family's name), `-webkit-text-fill-color` (`currentcolor`), `-webkit-text-stroke`,
   `-webkit-text-security`, `text-shadow`, `text-transform`, `text-indent`, `letter-spacing`, `word-spacing`,
   `font-feature-settings`, `font-variant`, `font-variation-settings`, `direction` and `unicode-bidi`. So a page font that
   redraws the digits and letters, a text fill, a case, a feature or a spacing set on the element or on the span reaches
   neither the span nor the label. The browser's own mark module draws it; no second copy of the mark's look is made. The span is the browser's: the isolated world keeps the subject it drew each span for,
   withdraws a span the page moves or removes and draws a fresh one in its element, and ties the card to that subject.
   A span with no box (a page root on the host that does not slot it) is hidden, as by an ancestor.
2. **Grant.** The page's `trust.score` grant, the one `orivon.trust.websiteScore` needs. No new capability kind. Without
   the grant the element draws the neutral mark (Web?), no provider is asked and no event fires. A page with no manifest
   holds no grant, so it can only draw neutral marks.
3. **What a mark can name.** `of` is an address as `websiteScore` reads it (`ipfs://`, `bzz://`, `https://<name>.eth`, a
   bare `<name>.eth`, each with an optional path), or an identifier `<type>:<value>` of a type
   `web3-score-provider.md` lists for a `website` (`cid`, `sha256`, `arw`, `btmh`, `btih`), at most 2048 characters. Only
   `website` subjects; an operation, a connection or an integration is not placeable.
4. **What is drawn.** Orivon has no display rule of its own. The element draws what the lead provider resolves for the
   subject: the graded mark its judged level gives (Web2 for 1, Web2.5 for 2 and 3, Web3 for 4, the provider's own look
   of it once the client reads its `marks.json`), and the mark its evaluation names beside it. Web2 is drawn when a provider
   judged it so. Web? is drawn only when no provider judged the subject (none on, no evaluation, no answer, a name that
   did not resolve, a level not counted at that address, no grant, or past the 64-subject cap or the origin's allowance). The tooltip, the accessible name and the card name
   the provider. Unprotected is about how a page itself was served and is never placeable. An element draws the red "!" whenever
   any provider's warnings name its subject (the union rule of `web3-score-provider.md`), and the card lists those
   warnings, named; the mark follows what the providers say, and a warning is theirs to give.
5. **A requested mark.** `mark` is optional. It names a mark id: a graded name (`web2`, `web25`, `web3`) or a provider's
   mark id, in the grammar the provider's file uses. It is honoured only when the resolution yields exactly that mark.
   A matching graded id draws the resolution unchanged; a matching added id draws that added mark alone beside the graded one. Otherwise the element draws the resolution as it stands,
   never the requested mark. A provider turned off yields no marks, so an id it defined is not honoured, and ids are
   not namespaced: they are read in the lead provider's file, which the page cannot name.
6. **The result.** A page holding the grant reads the result in one fixed shape, whoever the provider is:
   `{ graded: 'web3' | 'web25' | 'web2' | 'unscored', level?: 1-4, provider?: name, providerMarks?: [{ id, label }], warned?: true }`,
   through `orivon.trust.mark(of)` and the `orivon-mark-change` event on the element. A provider's styling never changes
   that shape. The result carries `warned: true` only on a graded verdict whose element draws the red "!", a warning any
   provider the person uses gave for the subject; it is absent otherwise, and a page without the grant reads no result.
   A Web? result never carries it, though a Web? element draws the "!" for a warning: a warning comes only from a provider
   that judged the subject, so on a Web? it could only mean a judged level not counted at the address named, and a granted
   page could probe the person's name resolution and routing through names it chooses. Every neutral reason still answers
   alike. `orivon.trust.mark` answers what an element would draw with no per-document cap, so it can return `warned`
   for a subject an element past the cap draws without the "!". Whether a provider warns is a fingerprint of the person's
   settings, which is why it sits behind the grant. The
   "!" reaches the page by no route the DOM offers: the mark has the same box with or without it (a mark with none ends in
   an empty item that takes the "!" slot's room), and the "!" is generated content and never text. The closed root protects the drawing, not the result: the page cannot restyle, redraw or read the pixels
   through the DOM. A granted page reads the same verdict through `orivon.trust.mark` and the event, so this is hardening
   of the drawing, and the grant is the gate.
7. **Spoofing.** A drawn look-alike is not prevented: no pixel property proves a mark real. A real mark is checkable by
   action. A click, Enter or Space the person makes on it (`isTrusted`) opens a browser card; a mark that opens nothing is
   not the browser's. A person can also ask the Web3 Score card under the address bar's mark to pulse every real mark. A page can always hide,
   cover, distort or starve the mark of events through an ancestor, stacking, a capture-phase listener or
   `pointer-events`; a `:has()` rule on ancestors would rewrite the page's own layout and is not used. Misattribution
   (a genuine mark of site A beside a link to B) is named; the card names the subject.
8. **The card.** It is a browser overlay anchored at the toolbar's own mark, the placement of the Web3 Score card, never at
   the page's rectangle, so it is drawn where a page cannot draw (`ADR-0052`). It opens for every element, resolved or
   neutral, and names the subject, the provider, the origin that placed the mark, and, when the placing page's own mark is
   Unprotected, that. Only a trusted press opens it, checked against the browser's own record of the input.
9. **Bounds.** Subject at most 2048 characters; at most 64 distinct subjects resolved per document (*provisional*: settled
   by the most marks a real page places, Explore asks about sixty); lookups share the origin's allowance with
   `websiteScore`; the observer is throttled; identical subjects are looked up once per document; a change of `size` or
   `mark` asks nothing, and a change of `of` names a new subject that counts against the 64; top frame of a tab only. A
   lookup follows the tab's route as a page's `websiteScore` does, a private window and a tunnel included.
10. **Providers' marks.** Data only, as `ADR-0209-a-web3-score-provider-judges-integrations-and-defines-marks` settles: typed
    values the client writes back, never CSS or an address. A provider's mark reaches the page only as an `id` and a plain
    `label` of at most 12 characters in `providerMarks`.
11. **The shared module.** The element draws from the one mark module and stylesheet every other surface imports. Its
    import into the preload is the implementation's to record in `src/preload/README.md`.
12. **Who may use it.** Pages of external sites with a grant. Orivon's own pages call the shared module directly and do
    not use the element.
13. **Degrade.** The element's own content is for a browser that does not know it and is not drawn by Orivon. In a frame
    inside a page, a `<webview>` guest, an extension's page, or any tab whose preload did not run, the element stays as
    the page wrote it and nothing is asked.
14. **Privacy and debugging.** `docs/privacy/outbound-requests.md` row 10, `web3-score-provider.md` and the grant's
    explanation say that a page's markup triggers lookups with no script. For `orivon://report`, each element records
    why it is neutral (no grant, none on, none judged, over the cap or the allowance, a subject that names nothing),
    in the report data and never in the page.
15. **Amends** ADR-0058 and ADR-0006, above.

## Context

The owner asked that Web3 Marks be deployable by Web3sites, in the style set browser-wide for that exact mark, with the
provider resolving the data the site gives it into a scoring, and the site putting the mark where it wants it in its HTML.
Until now a page could fetch a raw number with `orivon.trust.websiteScore` and had to draw the mark itself, with its own
CSS and its own display rule. No part of Orivon put a browser-drawn thing in page content, bar `<webview>`.

Measured on Electron 44.9.3 (Chromium 152.0.7977.167), Linux, software rendering, in an ordinary tab with the real
preload:

- The isolated world can call `attachShadow({ mode: 'closed' })` on an unknown hyphenated tag. The page's `shadowRoot`,
  `innerHTML`, `textContent`, `querySelector`, `composedPath()`, `elementFromPoint`, `getHTML` and `MutationObserver`
  do not reach into it, and a page that patched `Element.prototype.attachShadow` does not intercept the isolated world's
  call. This holds only on an element the page has not made a custom element and has not given a root.
- `customElements` is `null` in the isolated world.
- `isTrusted` separates the person's click, Enter and Space from every event a page scripts, and a page cannot make its
  event read as trusted.
- A user-origin `!important` sheet from `webFrame.insertCSS` outranks stylesheet `!important` of any specificity, inline
  styles (also `!important`) and a running animation on the host element, and the page can neither list nor remove it.
  The seven properties first proposed were not enough: `scale`, `translate`, `content-visibility`, `mask-image`, `zoom`
  (each hides the mark) and `pointer-events` (kills the click) also needed resetting.
- The default build gives a page no DOM-to-canvas paint of the closed root.
- Drawing into the root of a `<span>` the isolated world creates itself closes the two ways the page reaches a root on the
  host: `ElementInternals.shadowRoot` and a declarative closed root adopted without an error.
- Inherited text properties cross a closed root, and a page's rules reach the span the browser makes (`orivon-mark>*`).
  With the span reset in the user-origin sheet, the span's computed `font-family`, `-webkit-text-fill-color`,
  `text-transform`, `font-feature-settings` and `letter-spacing` are the browser's whatever the page sets on the element or
  the span, and the engine's report of the fonts it drew the label with names no font of the page's, though the page's
  `@font-face` redefines every printable character and is also served under the names `system-ui` and `sans-serif`. The end-to-end
  spec reads both back.

This ADR claims nothing beyond that, and names each limit:

- What a page can still read back of the drawing is the grade and what the result carries, which for a page holding the
  grant includes `warned` on a graded verdict. It can read the span's computed style (the browser's own values) and the closed root's `:host` rules through
  `getComputedStyle`, and, on the host element, read it through `ElementInternals` or a pre-seeded serializable declarative
  root; it can find the label's text, which is real text so that a screen reader says it, with `window.find`; and it can
  measure the box, which follows the label, the provider's look and the added mark, all of them in the result. It cannot
  learn from the box, the text or a selection whether a provider warns about a Web? subject, which the result leaves out
  on purpose: the mark is as wide with the "!" as without, which also keeps a mark from moving when a warning arrives or
  goes, the "!" is generated content (`window.find` does not match it and a selection does not hold it), and a page that shrinks the element
  to its content, to its minimum or to a pixel reads the same width, height and scroll width either way. What it cannot
  read through the DOM is on the screen: anyone who sees the mark sees the "!", a page the person lets capture its tab
  (`getDisplayMedia`, element capture) or an embedding app's `capturePage()` included. That is why the element is gated by
  the grant and why the root goes on a span the browser makes.
- `attachShadow` throwing does not make the design fail closed: a declarative closed root is adopted without an error.
- The mark can be hidden, distorted or covered by an ancestor, by stacking or by `display:none`, which a sheet on the
  element does not reach. A page can also remove the span, move it, or give the host a shadow root of its own with no
  `<slot>`, which leaves the span without a box; the spike measured only a slotting root.
- `isTrusted` does not prove the person meant to press the mark, and does not promise the isolated world hears the click:
  a page can swallow `click` and `keydown` in the capture phase, put an element over the mark, or switch its hit testing off.
- The engine ships a DOM-to-canvas paint (`drawElementImage`) that reads a closed root's pixels exactly when its Blink flag is
  on, and element capture behind the screen-sharing picker reads pixels today. A future Chromium may turn the first on.
- Windows, macOS, OS-level input and screen readers were not measured. The implementation checks Windows and macOS
  through the cross-OS run before it ships.

## Alternatives considered

- **A custom element defined in the page's world.** Rejected: its code, prototype and private state live where the page can
  wrap or hook them, which is why `window.orivon` carries an attribution filter and a fail-closed fallback. It also leaves a
  drawn root the page can reach through `ElementInternals`.
- **A closed root on the page's own element.** Rejected: measured to be readable and alterable by a page that registered
  the tag first, and silently adopted when the page pre-declared a closed root.
- **A `WebContentsView` laid over the page at a rectangle the page reports, one per mark.** Rejected as `ADR-0039`
  rejected a stand-in plus an overlay: a separate view always draws above the page's own menus and dialogs, ignores its
  clipping, follows scroll only by polling, costs a process per mark (a directory of sites places about sixty), and the
  widget placement's 48 pixel floor does not fit a 20 pixel mark.
- **A frame of an `orivon:` document.** Rejected: Orivon's own documents cannot be framed, and a frame has no preload.
- **A style-only API that hands the page the mark's tokens.** Rejected as the answer: it gives no signal a mark is real. It
  stays what it is: a granted page that wants its own layout reads `orivon.trust.mark` and draws itself.
- **A new `trust.mark` capability kind.** Rejected: the result is readable by a granted page whichever kind gates the
  element, so a second kind promises a limit the platform cannot keep (`ADR-0039`'s reason for refusing a show-only grant),
  and it adds a row to every exhaustive switch over a kind.
- **Also gating on the `WEB3_SCORE_0_1` read code grant.** Rejected for now: one gate keeps one sentence of consent. A
  site that holds only the code draws neutral marks.
- **No grant, an element that anyone can place.** Rejected: pixel readback exists (`getDisplayMedia`, element capture,
  an embedding app's `capturePage()`), so a mark the page may place with no consent would tell it what the person's
  providers say about any site.
- **Orivon's own display rule for a subject it has not loaded** (a judged 4 as Web3, a judged 3 as Web2.5, anything else as
  Web?). Rejected by the owner: the providers decide what a mark shows.
- **Drawing the neutral mark, or nothing, for a requested mark the resolution does not yield.** Rejected by the owner:
  the resolved mark is drawn.
- **The mark of a pointer's target (`for-link`).** Not adopted: the card names the subject, which is what misattribution
  needs, and a binding to a neighbouring link is an option when that proves too weak.
- **A `provider` attribute.** Rejected: a page that names a provider can probe which providers the person has on, and the
  lead provider is the person's choice.

## Reasoning

The two things a mark is for are saying something about a subject and being trustworthy because the browser said it. A
page can already say the first with a number it fetched. Only the browser can do the second, and only by action: a page
can draw every pixel of a look-alike, so the design keeps a real mark checkable by a press that opens a card at the toolbar
line, where a page cannot draw. The isolated world is the one place a page's own scripts cannot wrap the code that draws.

Owning the drawing and not the result is the honest split. The result is a verdict the page could already have fetched
(the level and the provider come from `websiteScore`) plus what the verdict adds: the marks it names and, on a graded
verdict, whether a provider warns, which `websiteScore` does not give and the grant therefore gates. The owner wants a
page to be able to use it, and a shape that never varies with the provider (`graded`, `level`, `provider`,
`providerMarks`, `warned`) lets a page rely on it while each provider decides how it looks. The grant is the whole privacy decision:
the person agreed to let this site have providers asked about sites it names, and an element is another way of naming one.

## Consequences

- `src/contracts/mark.ts` is a seventeenth contract file, and `OrivonTrust` gains `mark`. Apps that read the contract
  files see the change, so it lands alone and its line goes under `### Changed for apps`.
- A page's markup triggers provider lookups with no script call and no further prompt. The provider learns the pattern of
  buckets a page produces, as it does for `websiteScore` ([What the provider
  learns](../architecture/web3-score-provider.md#what-the-provider-learns)). The grant's explanation names it.
- The preload gains a watcher that runs in every ordinary tab's top frame. It must stay inert until the browser says,
  bound its work and expose nothing to the main world.
- A drawn look-alike stays possible and a misattributed genuine mark is possible. The security model names both.
- The user-origin sheet is a growing property list that must be kept with the engine: a property that hides an element and
  is missing from it is a way to hide the mark. The span's reset stands on `all: initial` for every property the list does
  not name; the end-to-end spec reads the named ones back.
- The "!" slot's width is a number the drawing keeps equal to what the shared sheet's "!" adds (its gap, width and margin,
  less the row's gap); a unit test reads both and fails when one moves.
- Because a provider's `label` reaches the page, the 12-character plain-text rules of `P/marks.json` are what keeps a page
  from receiving markup from a provider.
- The spike's measurements are Linux and Electron 44.9.3 only. Another engine version, or Windows or macOS, can differ, and
  the implementation's end-to-end specs and the cross-OS run are what show it.
- `WEB3_SCORE_0_1` does not gain the member now. A site that holds the code and not `trust.score` reads nothing of marks.

## Reversibility

- **Cost to reverse:** moderate before an app uses the element, expensive after. The element and the member are additive,
  but a Web3site that places marks would lose them, and the result shape is a promise to every page that reads it.
- **What would make us revisit:** the engine turning on a DOM-to-canvas paint by default (the drawing's integrity then
  needs a second look); a measurement on Windows or macOS that differs from Linux; or a real page that needs more than 64
  distinct subjects, or marks outside the top frame.
