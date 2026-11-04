# `src/main/shell/state/`: what a feature adds to the chrome's state

**What lives here.** One `ShellStatePart` per field a feature adds to `ShellState`, the object main pushes to the
chrome view: `home.ts` (whether the toolbar shows the Home button, live with its setting) and `shortcuts.ts` (the
bindings the chrome names in tooltips, live with the Shortcuts settings), `groups.ts` (each window's tab groups),
`side-panel.ts` (whether the panel is open, on which side, and the narrowest window that has one),
`site-access.ts` (what the page in front was asked for and answered, for the address bar's chip),
`files-failed.ts` (how many files the page in front asked the verifier for and did not get, for the address bar's mark that the page is not whole), `popups-blocked.ts` (how many windows the page in front tried to open and was refused, for the pop-up chip), `sharing.ts` (what the page in front is sharing, for the sharing chip),
`full-screen.ts` (whether the window fills the screen, for the window buttons the chrome draws on macOS then),
`content-blocked.ts` (whether the page in front is on a site with JavaScript, images or sound switched off, for the
mark on the address bar's key) `integration-wait.ts` (what the page in front, or the name it is loading, has waited half a second on from a standard code, for the address bar's status chip: the oldest such call in the standards service's tracker, "Asking <the module's wait words>..."; it pushes when a call grows old enough to show and when it settles, so a quick call pushes nothing), and `payments.ts` (how many payments are running or waiting for the person, for the dot on the wallet button), and `extensions.ts` (how many extensions are loaded and whether the Extensions button
shows, live with its setting and with extensions loading) and `entry-changes.ts` (no field: it pushes the state when an app's permissions change,
so the chrome asks again whether the key wears its dot). Each is listed in
[`../shell-state-parts.ts`](../shell-state-parts.ts), which reads every part on each push and unsubscribes its
watchers when the window closes.

**Tied to Electron, no.** A part reads the shell's services and returns plain values.

**What it depends on.** `../shell-state-parts.ts` and the services a part reads (settings, shortcuts, and for `integration-wait.ts` the call tracker of `../../standards/call-tracker.ts` through `services.callWaits`).

**What it must never import.** `electron`, or a renderer.

**Owner stream.** `shell`.
