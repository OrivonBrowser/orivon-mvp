# `src/main/shell/confirm-sheet/`: the three-part confirmation

**What lives here.** The sheet a signature is confirmed in, and the wash that dims and silences the page while it is
up. A confirmation has three parts: the shell draws the frame (who asks, the asker's Web3 Score, the operation's
score, the risk) and the facts strip (what a code's decoder read from the payload itself), and an integration may
draw the body between them. Nothing here is signed; the caller asks and acts on the answer.

| File | Job |
|---|---|
| `confirm-spec.ts` | Pure: the `ConfirmSpec` a caller supplies, its cleaning (line breaks, control and bidirectional characters, runs of space, length), the payload style forced on a row the shell does not know, the risk to double press, and the view the sheet's page is sent |
| `confirm-gate.ts` | Pure: the guard (500 ms after the page reports itself drawn, and after a key), the pair of presses a high or severe risk needs and the minimum gap between them |
| `confirm-sheet-overlay.ts` | `confirm-sheet`: the centred sheet that takes focus; what its page may send (drawn, press, close), the phases after Confirm, and the re-arming on a move, a focus and a restore |
| `confirm-cover-overlay.ts` | `confirm-cover`: a transparent cover over the whole tab area that dims the page and takes the pointer, the wheel and the keys |
| `input-block.ts` | The second layer of the wash: a tab's `before-input-event` and `before-mouse-event` are dropped while it shows |
| `ask-confirmation.ts` | `askConfirmation(window, tabId, spec)` answers `confirm`, `reject` or `cancelled`: one sheet at a time per tab, one wash held for all of a tab's sheets, fullscreen left first, every sheet cancelled by the tab's first cross-document navigation or by the wash ending |
| `confirm-anchor.ts` | `askConfirmationAnchored`: a confirmation with no tab, asked over `orivon://wallet/activity`; `unavailable` in a private session, one waiting ask per integration |
| `confirm-for-contents.ts` | `openConfirmationForContents(contents, spec)`: the same sheet for the tab that holds a given page, for a caller that knows its page's `webContents` and no tab id; a page that is no tab answers `cancelled` |
| `dev-confirm-hook.ts`, `install-confirmations.ts` | The e2e build's test hook (`__orivonDevAskConfirmation`) and the installer that wires it |

**Tied to Electron.** `confirm-cover-overlay.ts`, `confirm-sheet-overlay.ts`, `ask-confirmation.ts` and `input-block.ts` (overlay views, `webContents` events). `confirm-spec.ts` and `confirm-gate.ts` are durable.

**What it depends on.** `../../overlays/` (the host and the tab slots), `../window-registry.ts`, `../question/question-spec.ts` (the guard and double-press timings), `../../consent/risk-scale.ts` (the risk table), `../../../trust/website-level.ts` (score levels) and `../../loading-screen/` (the dev hook).

**What it must never import.** A wallet, an Account or any integration: the sheet is asked, it never asks. The
sheet's page is [`../../../renderer/overlay/confirm-sheet/`](../../../renderer/overlay/confirm-sheet/).

**Owner stream.** `shell`.
