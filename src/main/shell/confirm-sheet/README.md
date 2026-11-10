# `src/main/shell/confirm-sheet/`: the three-part confirmation

**What lives here.** The sheet a signature is confirmed in, and the wash that dims and silences the page while it is
up. A confirmation has three parts: the shell draws the frame (who asks, the asker's Web3 Score, the operation's
score, the risk) and the facts strip (what a code's decoder read from the payload itself), and an integration may
draw the body between them. Nothing here is signed; the caller asks and acts on the answer. The same sheet carries an Account's panel opened to set the
Account up (`setup` on the spec): a title, the panel and one Close, with no facts and no Reject or Confirm.
A spec may carry `unprotected`, set by main from the browser's own record of the asking page and never from a request: the facts strip then shows the address bar's red Unprotected mark and a line saying the page's files came from a server nothing could check.

| File | Job |
|---|---|
| `confirm-spec.ts` | Pure: the `ConfirmSpec` a caller supplies, its cleaning (line breaks, runs of space, and every character that draws as nothing or as a blank, control and bidirectional marks among them, which `cleanLine` spells as `\u{...}` and never drops, so a reader that forgets to spell one cannot pad a row out of sight; length: a sheet lists 80 rows and a row holds `MAX_ROW_VALUE` characters, the longest text a message can draw with its quotes and a cut mark, so a sign-in's whole statement and each of its resources fit), the payload style forced on a row the shell does not know (a row the browser's own code marks `shell` is the one exception), the risk to double press, and the view the sheet's page is sent, with the room the window leaves it |
| `payment-body.ts` | Pure: the payment body a sheet can carry (ranked rows with their steps, the rule line, the notice, whether the rule can be set aside), the frame and the control a payment hands the sheet, and the sheet page's three commands and the payment's press |
| `confirm-gate.ts` | Pure: the guard (500 ms after the page reports itself drawn, and after a key), the pair of presses a high or severe risk needs and the minimum gap between them |
| `confirm-sheet-overlay.ts` | `confirm-sheet`: the centred sheet that takes focus; what its page may send (drawn, press, close, and for a payment select and waive), the phases after Confirm, the re-arming on a move, a focus, a restore and any change of what Pay would pay, and the room the window leaves the sheet, sent with the view and again at every move |
| `confirm-cover-overlay.ts` | `confirm-cover`: a transparent cover over the whole tab area that dims the page and takes the pointer, the wheel and the keys |
| `input-block.ts` | The second layer of the wash: a tab's `before-input-event` and `before-mouse-event` are dropped while it shows |
| `ask-confirmation.ts` | `askConfirmation(window, tabId, spec)` answers `confirm`, `reject` or `cancelled`: one sheet at a time per tab, one wash held for all of a tab's sheets, fullscreen left first, every sheet cancelled by the tab's first cross-document navigation or by the wash ending; a payment can hold the tab (by its web contents), so other sheets of that tab wait until its last signature has been asked: a navigation cancels the sheets held back and the hold goes on, and the sheets of the payment return the keyboard to the window's chrome when they close |
| `confirm-anchor.ts` | `askConfirmationAnchored`: a confirmation with no tab, asked over `orivon://wallet/activity`; `unavailable` in a private session, one waiting ask per integration |
| `confirm-for-contents.ts` | `openConfirmationForContents(contents, spec)`: the same sheet for the tab that holds a given page, for a caller that knows its page's `webContents` and no tab id; a page that is no tab answers `cancelled` |
| `panel-seam.ts` | The types the sheet shares with whoever draws an Account's panel, and the one slot the integration host registers its source in (`setConfirmPanelSource`): the sheet calls `resolve` and `open` on it and imports nothing of integrations |
| `panel-layout.ts` | Pure: the fixed height of a sheet that carries a panel, the bands main computes from the spec at fixed row heights, `roomForSheet` (the tallest a sheet with no panel may be in the window, from the window alone: the page bounds the sheet to it, so in a short window only the rows of the facts scroll, and in the shortest the sheet scrolls as a whole), and `panelRectFor`, which turns the page's report of its body box into the rectangle the panel may take (zoom factor, rounded inward, a gap, cut back to the room between the bands) |
| `panel-placement.ts` | `createPanelPlacement`: per sheet, decides the body (the Account's panel or the shell's), opens the panel when the page reports its box, keeps it where `panelRectFor` says on every move, lifts it with the sheet, restarts the guard on a key typed in it, a height asked for or a rectangle that changed, and closes it with the sheet |
| `device-strip.ts` | `createDeviceStrips`: the question above an Account's panel when its panel calls `requestDevice()`, `<Account> wants to connect to a USB device: <device>` with Connect and Cancel (a list when several match). Guarded as Confirm is (a guard's length after the page reports it drawn, and after a key; opening and closing it start Confirm's guard over); at most one is open per sheet. Pure over a clock |
| `dev-confirm-hook.ts`, `install-confirmations.ts` | The e2e build's test hook (`__orivonDevAskConfirmation`), which can also hold the guards' clock still and move it by hand, so that a spec's press is inside the guard, or two presses a given gap apart, however slowly its machine gets to them, and the installer that wires it |

**Tied to Electron.** `confirm-cover-overlay.ts`, `confirm-sheet-overlay.ts`, `ask-confirmation.ts` and `input-block.ts` (overlay views, `webContents` events). `confirm-spec.ts`, `confirm-gate.ts`, `device-strip.ts`, `panel-layout.ts` and `panel-placement.ts` are durable (`panel-seam.ts` is types and a slot; its one Electron import is a type).

**What it depends on.** `../../overlays/` (the host and the tab slots), `../window-registry.ts`, `../question/question-spec.ts` (the guard and double-press timings), `../../consent/risk-scale.ts` (the risk table), `../../../trust/website-level.ts` (score levels), `../../../standards/decoders/hidden-characters.ts` (the one list of characters that draw as blank and their spelling, which the wallet's readers share without the sheet importing a wallet) and `../../loading-screen/` (the dev hook).

**What it must never import.** A wallet, an Account or any integration: the sheet is asked, it never asks. An Account's panel
comes through `panel-seam.ts`, which the integration host fills in. The sheet's page is
[`../../../renderer/overlay/confirm-sheet/`](../../../renderer/overlay/confirm-sheet/).

**Owner stream.** `shell`.
