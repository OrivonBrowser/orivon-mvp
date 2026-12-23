# ADR-0138: An app marks its own tab, and opens developer tools from a click

- **Status:** proposed
- **Date:** 2026-12-23
- **Type:** product
- **Decided by:** AI recommendation accepted by default

## Decision
A registered app's own top page shows progress on its tab and the taskbar (`orivon.app.setProgress`), shows the web's
own app badge (`navigator.setAppBadge`) on its tab, and opens the browser's developer tools for its tab from a click
(`orivon.app.openDevTools`). None of the three is a capability: each touches only the caller's own tab, so no manifest
declares it. The dock and taskbar count is shown only for a site the person lets notify, never from a private window.

## Context
An app in a tab has no window of its own to draw on, and a ported or web app expects progress, an unread count and a
developer-tools menu item. The contract is [`src/contracts/app.ts`](../../src/contracts/app.ts).

## Alternatives considered
- **A capability for each.** Rejected: nothing leaves the tab, and a question for a line on a tab teaches people to
  accept questions.
- **The engine's own `setAppBadge`.** It sets the dock's count for any page, with no notification check, and draws
  nothing on a tab. Replaced for registered apps only; other websites keep it.
- **Trusting the page's user activation for developer tools.** Rejected: a page's claim is not evidence, so the main
  process checks its own record of a click or key press, and uses it up.

## Reasoning
The smallest surface that behaves as the standard does, drawn where the person already looks.

## Consequences
The dock's count is the browser's, so it sums sites. A registered app that holds a grant is never asked about
notifications, so its count reaches the dock only where the person allowed that site before or in Settings. Windows
shows a dot, not the number. The engine's own badge functions stay reachable from a frame or a worker of an app, as
they are from any website.

## Reversibility
- **Cost to reverse:** cheap
- **What would make us revisit:** apps use the dock count to nag, or one needs the number on Windows.
