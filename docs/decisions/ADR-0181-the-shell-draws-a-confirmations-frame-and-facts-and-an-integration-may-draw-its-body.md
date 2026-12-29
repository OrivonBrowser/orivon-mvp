# ADR-0181: The shell draws a confirmation's frame and facts, and an integration may draw its body

- **Status:** proposed. Amends [ADR-0052](ADR-0052-orivon-asks-every-question-in-a-panel-of-the-tab-it-is-about.md) for the one question that signs.
- **Date:** 2026-10-29
- **Type:** security
- **Decided by:** owner (a confirmation has three parts, and an integration may draw one of them);
  AI recommendation for the compensations and rules below

## Decision

A call that makes an Account sign, send or approve is confirmed in a **confirmation sheet**, not in the
question panel. The sheet has three parts, and who draws each is part of the decision:

1. **The frame, drawn by the shell:** the asker (the origin main read from the tab, with its Web3 Score and
   provider), the verb ("asks you to send 0.50 ETH"), the operation's own score or "Operation not rated",
   the risk word, and the two buttons.
2. **The facts strip, drawn by the shell from a decoder's output:** a headline, labelled rows and chips. The
   decoder reads the request; the request never supplies the strip. Every string is cleaned in main like page
   text under ADR-0052 (line breaks become spaces; every character that draws as nothing or as a blank (control,
   format and bidirectional marks, variation selectors, Hangul fillers, the Braille blank) is spelled as
   \u{...}, never removed; runs of spaces and combining marks shrink; length is capped). A row whose label is not one the shell knows,
   a repeated label, and a value the decoder marked as taken from the request are drawn in a **payload style**
   that no shell row has, under the caption "From the request", so a message that reads "Low risk" is a
   payload row and not the risk. A request with no known risk reads as severe.
3. **The body, drawn by the shell or by the Account that will sign.** The shell's own body is a "Details"
   list. An integration's panel (the `panel` member of its descriptor) may fill the body, confined to that box.
   The body cannot answer: only the sheet's Reject and Confirm do, and the sheet says so ("Only Reject and
   Confirm here answer"). A key pressed in the body restarts the guard below.

**Only the signing Account's panel is drawn.** Main sets the body from the registry entry of the Account that
will answer the operation, never from a field of the request, a Crypto's output or a page. Every other
participant gets the shell's "Details" body. When the Account's origin holds anything its per-origin rule
refuses (for keys held here or on a device, any egress entry or any declaration of uses; for keys held
elsewhere, anything beyond the one transport its descriptor names), the shell draws its own body instead.
This reading is *provisional*: the owner's decision and the specification admit a wider one, and a real
integration that is not an Account and needs the body would settle it through its own ADR. Narrowing later
would break integrations; widening later is additive.

### How the Account's panel is placed

The panel is the node runner's view (one implementation of an integration's page in the browser's window), opened in the session
of the Account's own host, so it has that host's seal and storage and no other declaration's. It gets one preload, `orivonPanel`,
which reads the operation (the code, the facts the decoder read, the operation id, and no who-asks line, site, score or
on-behalf-of), rejects, says what height it would like, and hears that the confirmation is ending. Rejecting can only refuse.

A sheet that carries a panel fits what is in it, within the room the window leaves. The room is worked out from the window alone, between
600 and 820 pixels, and main works out the rest from the spec at fixed row heights and from the height the panel wants: the request's
rows come first (the asker and the facts form one band, as tall as its words need, cut back only to leave the panel at least 140
pixels, or what it wants when that is less; the band scrolls inside itself when it is cut), followed by a line "Shown by <name>
(<origin>)", the box for the panel, and a foot of 84 pixels that holds the buttons. The box is as tall as the panel wants, never less
than 64 pixels and never more than what the rows leave, so the sheet is as tall as the four together and a panel that draws a sentence
leaves no empty box. What the panel wants is what its page asked for with `setHeight`, or, for a page that never asks, what the browser's
preload measures of the page's own content (the box of its root element, reported once it has held for a moment); a setup's panel keeps
every pixel of the room. A panel can only take room the rows do not need: whatever it asks, the rows' band is never smaller than it is
for a panel that asks nothing, and the sheet is never taller than the room. The sheet's page reports the box; main multiplies it by the sheet's
zoom factor, rounds it inward with a gap, cuts it back to the room between its own bands and hides the panel unless the sheet is the
height main worked out for it. The height and the rectangle are worked out again on every move, resize and change of what the panel
wants. The buttons move when the sheet's height does, as they do when the window is resized, so each `setHeight`, each key typed in the
panel, each change of the rectangle and each measure of the page that changes the sheet's bands restarts the guard and disarms the first
press of a pair: a panel that resizes itself on its first click cannot put Confirm under a pointer already on its way to the second.
The keyboard stays with the sheet until the panel is clicked. A Tab typed in the panel is taken by the browser before the panel's page
sees it and moves focus round the panel's own controls, so no Tab reaches Confirm or Reject; Escape gives the keyboard back to the sheet's
frame, which is the way out for a person using the keyboard. When the window is too short for the sheet at its least height, or the
origin holds what an Account's origin may not, the sheet draws the shell's own body.

### Why this is weaker than the question panel, and what makes up for it

The question panel is trusted because it crosses the toolbar line, which a page cannot draw over. The sheet
is centred in the tab area, where a page can draw anything, including a copy of the sheet. It does not rely
on its place. It relies on these rules, each enforced in main:

- **The page behind is dimmed and takes no input.** A view over the whole tab area (both panes of a split
  window) paints a translucent wash; main drops the tabs' `before-input-event` and `before-mouse-event` while
  it shows, so a click, a middle click, a wheel turn and a key reach no page. A page-drawn copy therefore
  cannot sit on a live page that looks normal beside the real sheet.
- **The wash cannot be taken away by another cover.** While the wash holds a tab's cover, a newer cover ask
  (the loading screen, a first-visit screen) ends as replaced and is never shown. One wash is held per tab for
  all of that tab's sheets and is withdrawn after the last, so the page is never undimmed between two sheets.
  If the wash ends before the sheets have their answers, every sheet of the tab is cancelled.
- **A navigation cancels.** The first main-frame, cross-document `did-start-navigation` of the asking tab,
  from the page, the address bar or anything else, cancels every sheet of the tab without waiting for the
  commit. The answer is about the page that asked. Unlike a consent question under ADR-0052, the page is not
  held in place meanwhile: it is dimmed and inert, and leaving it ends the question.
- **Fullscreen is left first.** A page in HTML fullscreen is asked to let go before the sheet shows, and the
  sheet is not shown if it does not within five seconds. Otherwise the page could leave fullscreen as the
  pointer travels to Reject and put Confirm under it.
- **The buttons ignore the person until the sheet has been still.** The guard is 500 ms from the moment the
  page reports itself drawn, restarted by any key other than a single Enter or Space, by the sheet moving, by
  the window gaining focus, being restored or leaving full screen, and by a key pressed in the body. It is
  counted in main. A held key's repeats never count.
- **High and severe risk need two presses.** The risk table the browser already has (the one that asks a grant
  twice) says which. The second press counts only when it comes at least 500 ms after the first and within
  1.5 s, and a first press that comes too early starts the pair again, so a habitual double-click, a held
  Enter, and a click followed by Enter inside the guard all leave the sheet unsigned. The button reads "Sign
  (press twice)" and then "Press again to sign".
- **The Web3 Score never softens the sheet.** It is shown beside the asker and the operation; it does not
  shorten the guard or remove the second press.
- **Confirm does not end the sheet.** After it, the sheet stays up showing "Waiting for your account..." until
  the Account answers, and shows "Your account could not sign: <reason>" with a Close if it cannot.

### A confirmation with no tab

A confirmation whose asking tab is gone or never existed is **anchored**: it opens or focuses
`orivon://wallet/activity` in the window last used and asks there, over that tab, naming the asker as the site
or "A payment in progress". Only callers with no tab by nature are anchored: an internal principal whose work
has no tab to ask on (a payment leg that runs after the tab closed, a refund at the next launch), and an
integration principal whose chain has no site at its root. A call whose chain starts with a site asks on the
site's sending tab; if that tab is gone, has left the origin or is not a tab, the answer is `cancelled` and the
page reads "closed". It is never anchored, so a closed page cannot make the browser open a tab on its own.
Closing the anchor tab while a sheet waits cancels it; with no normal window it cancels; in a private session it
answers `unavailable` and never anchors in another window. One anchored ask per integration principal may be
waiting, so one integration cannot fill the anchor tab's queue and push a payment out. Nothing is signed
without an answered sheet.

## Context

ADR-0052 draws every question in a panel that hangs from the address pill, so a page cannot copy it. A
signature needs more than a question: it needs the facts of what is signed, which only a decoder can read, and
some Accounts (a hardware wallet) have to show their own screen's worth of detail inside the confirmation. A
panel the width of a question holds neither. The sheet is bigger and sits where a page can draw, so its
protection has to come from the rules above.

## Alternatives considered

- **Keep the question panel for signatures.** It is the strongest surface, but it has no room for facts and
  cannot carry an Account's panel.
- **A sheet that crosses the toolbar line like the panel.** It would be both strong and large, but a large
  card over the toolbar hides the address bar, the one place that shows which tab asks.
- **Let any integration draw the body.** It would let a Crypto or a Payment integration, which hold no keys,
  put its words in the middle of a confirmation. The frame protects the person from exactly those; an Account
  can sign without asking at all, so drawing its body gives it no new power.
- **Hold the page in place meanwhile, as for a consent question.** The held page can still draw beside the
  sheet. Cancelling on the first navigation and dimming the page leaves nothing live to copy from.
- **Dim only the asking pane.** In a split window the other pane, possibly another tab of the same site,
  would stay live and could draw a counterfeit sheet beside the real one.

## Reasoning

A page cannot be stopped from drawing in the tab area, so the sheet makes a page's drawing there useless: the
page is dimmed and inert, so nothing on it can be clicked or typed into, the sheet's words come from main and a
decoder and not from the request, and its buttons cannot be rushed. The place of the sheet stops being the
thing the person has to trust.

## Consequences

- A signature is weaker against a look-alike than a question is, and the compensations above are load-bearing.
  A change to `src/main/shell/confirm-sheet/` is reviewed as a change to the consent surface.
- A person cannot use the page behind the sheet, only the shell around it, until the sheet is answered.
- A page that navigates away from its own pending signature cancels it; the Account reads "cancelled".
- The wash and the cover rules live in `src/main/overlays/` (`blocksInput`, a tab's held cover) and are shared
  by any later surface that must stand alone over a tab.
- An Account's panel is drawn only for the Account that signs, so another kind of integration that wants a body
  needs its own decision.
- The sheet that carries a panel is at least 600 pixels high, as tall as the window leaves it up to 820, and needs a window
  whose page area holds the least; in a shorter window the shell's own body is drawn.

## Reversibility

- **Cost to reverse:** moderate
- **What would make us revisit:** a measured case of a page reaching input through the wash, of a sheet shown
  over a live page, or an integration that is not an Account and has a real need for the body.
