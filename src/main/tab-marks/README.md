# `src/main/tab-marks/`: what an app's page puts on its tab

**What lives here.** `orivon.app.setProgress`, `orivon.app.openDevTools` and a registered app's
`navigator.setAppBadge`, after the control channel has checked the caller.

| File | Holds |
|---|---|
| `marks.ts` | The marks by page, the window's progress and the dock's total, and the four-a-second throttle |
| `tab-surface-host.ts` | What the control channel calls: keeps the marks, redraws the strip, the taskbar and the dock |
| `marks-signal.ts` | The tab signal: the marks in the tab's state, what takes them away, and the click or key press `openDevTools` needs |
| `install-tab-marks.ts` | The Electron calls, published as `ctx.tabSurface` |
| `badge-image.ts` | The picture Windows lays over the taskbar entry |

**Tied to Electron** in `install-tab-marks.ts` and `marks-signal.ts`; the rest is pure.
The strip draws a mark in [`../../renderer/chrome/tab-marks.ts`](../../renderer/chrome/tab-marks.ts).

**What it must never import.** [`../shell/tabs.ts`](../shell/tabs.ts).
