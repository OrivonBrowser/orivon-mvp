# ADR-0135: A Web3site's second window is a real window, after a question

- **Status:** accepted
- **Date:** 2026-12-23
- **Type:** security
- **Decided by:** owner

## Decision

When a registered app's page calls `window.open` with window features from its tab, the browser asks "This Web3site wants
to open a page in a new Window", with "Open" and "Refuse". Open makes a window of the system holding that one page under a
bar with its address; Refuse opens nothing. Every other open stays what it was: websites' popups are tabs.

## Context

Applications ported to the web and applications built for it use a second window (a detached player, a wallet sign-in, a
tool palette). Every popup was a tab, because a window without an address could imitate another program (T18).

## Alternatives considered

- **Keep tabs only.** Loses what a second window is for: two things on screen at once.
- **A window with no question.** Any app could cover the screen with windows the person did not expect.
- **A new manifest capability.** A permission held for good, where the choice is about one window at one moment.
- **A window of its own implementation.** A second copy of permissions, downloads, dialogs, find, zoom and printing.

## Reasoning

The question puts a person between the page and the window, and the bar removes what made a window dangerous: the address
cannot be hidden. The window is the shell's own with one tab, so what works in a tab works in it.

## Consequences

- The window exists before the answer, so `window.open` returns one the app can talk to, on its empty first document.
  It is held: not attached to any window, muted, nothing loaded into it (an address it is sent to meanwhile is loaded
  after Open), and its window opens, dialogs, `print()`, questions and downloads refused. What the opener writes into an
  empty document with its own script runs there, unseen; a frame's own `print()` inside it is not stopped.
- The load after Open is made by the browser, not by the opener's renderer: it carries the referrer and body the open
  had, and is not held to the `SameSite` rules of a request the page itself starts.
- A page of another origin is held the same way, so it keeps `window.opener` and can answer the app, which is how a
  sign-in popup returns. An address that would not be a popup of the opener's session (another app, an address another
  session serves) is made only after Open, and the caller gets `null`. An iframe's open is told apart by its opener
  frame, or for such an address only by its referrer.
- The bar holds the security shield, the host, the sharing mark while the page shares a screen (it leads back to the
  sharing bar and its Stop) and, when there is room for the whole host, the Web3 mark. A host that does not fit is cut
  at its start. A plain-`http` page keeps its warning icon. The window cannot be made narrower than
  the site's registrable name beside the shield and the system's buttons needs, up to the screen's width.
- A navigation in the window follows the tab rules: the view is rebuilt for another origin, without the app's
  `orivon.*`. Closing that page does not put it on the list of closed tabs.
- The window closes with its page as a tab does. Closing the opener's tab leaves it open. It is not restored with a
  session, is never made in kiosk mode, and is private when its opener is.

## Reversibility

- **Cost to reverse:** moderate (apps come to rely on a second window).
- **What would make us revisit:** people pressing Open without reading it, or a page imitating a program despite the bar.
