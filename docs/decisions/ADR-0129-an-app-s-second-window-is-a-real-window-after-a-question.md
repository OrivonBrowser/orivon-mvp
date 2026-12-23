# ADR-0129: An app's second window is a real window, after a question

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

- The page exists before the answer, so `window.open` returns a window the app can talk to. It is held: not attached to
  any window, muted, its window opens, dialogs, questions and downloads refused, and it may not go where a popup of its
  session would not. `window.print()` called by a held page is not intercepted.
- An address that would not be a popup of the opener's session (another app, an address another session serves) is loaded
  only after Open, and the caller gets `null`. An iframe's open is told apart by its opener frame, or for such an address
  only by its referrer.
- A navigation in the window follows the tab rules: the view is rebuilt for another origin, without the app's `orivon.*`.
- The window closes with the app's permissions (revoked, uninstalled, blocked), as its tabs do; closing the opener's tab
  leaves it open. It is not restored with a session, is never made in kiosk mode, and is private when its opener is.

## Reversibility

- **Cost to reverse:** moderate (apps come to rely on a second window).
- **What would make us revisit:** people pressing Open without reading it, or a page imitating a program despite the bar.
