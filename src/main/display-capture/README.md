# `src/main/display-capture/`: sharing a screen, and an app's camera, microphone and screen

**What lives here.** Screen sharing for a page in a tab, website or registered app
([ADR-0055](../../../docs/decisions/ADR-0055-a-page-shares-a-screen-only-through-orivon-s-picker-and-only-by-a-call-orivon-makes.md)):
the gate that grants a capture only to the call Orivon's preload makes after the person picked, the picker, and what
the window shows while a share runs.

It also holds the app door of `media.camera`, `media.microphone` and `media.screen`
([ADR-0032](../../../docs/decisions/ADR-0032-camera-microphone-and-clipboard-read-join-the-grant-model.md),
[ADR-0055](../../../docs/decisions/ADR-0055-a-page-shares-a-screen-only-through-orivon-s-picker-and-only-by-a-call-orivon-makes.md)):
a grant in the ledger, offered at install consent with the app's other capabilities, asked at run time when the
manifest declares the kind and none is held, and revocable in Settings like any other.

| File | Job |
|---|---|
| `types.ts` | Pure: the shapes the gate, the picker, the indicators and the app media grants share |
| `display-tickets.ts` | Pure: the one-shot ticket per frame that tells the gate which `media` request with no device type is the call Orivon's preload made after the pick; refuses the first request under a ticket (the preload's canary, or a page's request ahead of it), holds the one that follows the canary's report, allows exactly one, denies the rest, and marks a frame suspect after a request with no ticket |
| `display-asker.ts` | The per-site asker that owns the `media` request with no device type, grants it only against a ticket, answers the `display-capture` check, and after a grant makes sure the display handler took the choice |
| `end-unexpected-capture.ts` | The backstop for a capture that is not the picked one: ends the tab's renderer and logs why |
| `frame-key.ts` | The ticket key of a tab's top frame |
| `display-policy.ts` | Pure: whether a page may be shown the picker (the person's block first; an app that declares `media.screen` with its grant; everything else as a website) |
| `display-gate.ts` | Pure: from the page's pick to the ticket: who asked, one picker per tab, fresh activation after a refusal (kept across a navigation, for the refused origin), the picker, the arm and called steps |
| `display-ipc.ts` | The tab preload's channels, read strictly: the sender is a tab's top frame, the payload has exactly its keys |
| `display-handler.ts` | What the session's display handler answers: the ticket's choice as Electron's streams; starts the share |
| `share-registry.ts` | The running shares: starts on the display handler's answer (unconfirmed until the preload reports its call received the stream), ends on the tracks of a confirmed share, a failed call, the requester's page, the shown tab's destruction, and Stop; marks a picked tab pending until its share starts |
| `install-display-capture.ts` | Wires the above into the shell: the asker (added first), the handler, the channels, the registry, the page's lifecycle |
| `bindings.ts` | Where the gate finds the picker, the app media grants and the share registry; each refuses until bound |
| `app-media-grants.ts` | Pure: `AppMediaGrants`, the interface the display gate reads. `held` reads the ledger; `request` asks for a declared kind that is not held, and refuses a kind a no without a pressed Deny covers until the page loads again |
| `app-media-asker.ts` | Pure: the `SiteAsker` that answers `media` for the kinds an app's manifest declares, on its top frame: a block wins, undeclared kinds are asked as a website, a device check reads `held`, and everything else is `undefined` |
| `install-media-grants.ts` | The installer: builds the grants over the broker and the request-grant flow, binds them where the display gate finds them, and adds the asker to the registry |
| `install-display-ui.ts` | The shell installer for the picker and the indicators: binds the picker the gate asks, and starts what draws a running share |
| `picker/` | The picker: `choose-display-source.ts` (the `ChooseDisplaySource` the gate asks), the `screen-share-picker` overlay (`picker-overlay.ts` with its pure model, view, tab list, source feed and store), and the real wiring (`picker-real.ts`, `picker-platform.ts`); the test build's picker is [`../dev/dev-display-chooser.ts`](../dev/dev-display-chooser.ts) |
| `indicators/` | What shows while a share runs: the sharing bar overlay (`sharing-bar.ts`), the sentences (`shares.ts`), one subscription to the bound registry (`share-events.ts`). The tab badges and the address-bar chip read the registry through `../shell/signals/sharing.ts` and `../shell/state/sharing.ts` |

**What it depends on.** `electron`, [`../channels.ts`](../channels.ts), [`../dev/dev-display-chooser.ts`](../dev/dev-display-chooser.ts) (the test-only picker the installer exposes in an e2e build), [`../sessions/`](../sessions/) (the permission gate and its per-site asker
registry), [`../site-settings/`](../site-settings/) (the `screenShare` kind, the stored block, `declaresCapability` and `isRegisteredAppOrigin`),
[`../overlays/`](../overlays/) (the picker and the bar), [`../shell/`](../shell/) (the windows, tabs and tab
signals), [`../consent/grant-prompt-origin.ts`](../consent/grant-prompt-origin.ts) (how a site is written for the person) and [`../memory-saver/media-in-use.ts`](../memory-saver/media-in-use.ts). The app door also takes [`../../broker/policy/origin.ts`](../../broker/policy/origin.ts) and [`../consent/request-grant.ts`](../consent/request-grant.ts) (the `DialogCaller` type only: the question itself arrives through the context's `requestGrant`).

**What it must never import.** The renderer, or the rest of [`../consent/`](../consent/) at run time: an app's media grants
reach the gate through `bindings.ts`, bound by `install-media-grants.ts`. The app door (`app-media-*.ts` and
`install-media-grants.ts`) takes nothing of the gate beyond `types.ts` and `bindings.ts`: the question and its dialog
stay the request-grant flow's, so an app's media is asked in the same words and the same panel as its other grants.

**Owner stream.** `shell`.

**Electron dependence.** Tied to Electron. `types.ts`, `bindings.ts`, the ticket rules, and the app door's grants and
asker import no `electron` at runtime and are tested with fakes.

**Design notes.** [`DESIGN.md`](DESIGN.md).
