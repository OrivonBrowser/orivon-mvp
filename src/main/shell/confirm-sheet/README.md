# `src/main/shell/confirm-sheet/`: the three-part confirmation

**What lives here.** The sheet a signature is confirmed in, and the wash that dims and silences the page while it is
up. A confirmation has three parts: the shell draws the frame (who asks, the asker's Web3 Score, the operation's
score, the risk) and the facts strip (what a code's decoder read from the payload itself), and an integration may
draw the body between them. Nothing here is signed; the caller asks and acts on the answer.

| File | Job |
|---|---|
| `confirm-cover-overlay.ts` | `confirm-cover`: a transparent cover over the whole tab area that dims the page and takes the pointer, the wheel and the keys |
| `input-block.ts` | The second layer of the wash: a tab's `before-input-event` and `before-mouse-event` are dropped while it shows |
| `dev-confirm-hook.ts`, `install-confirmations.ts` | The e2e build's test hook (`__orivonDevAskConfirmation`) and the installer that wires it |

**Tied to Electron.** `confirm-cover-overlay.ts` and `input-block.ts` (overlay views, `webContents` events).

**What it depends on.** `../../overlays/` (the host and the tab slots), `../window-registry.ts`.

**What it must never import.** A wallet, an Account or any integration: the sheet is asked, it never asks. The
sheet's page is [`../../../renderer/overlay/confirm-sheet/`](../../../renderer/overlay/confirm-sheet/).

**Owner stream.** `shell`.
