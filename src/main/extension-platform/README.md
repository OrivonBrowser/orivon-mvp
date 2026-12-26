# `src/main/extension-platform/`: `chrome.*` in the main process

**What lives here.** The half of Chrome's extension APIs that Electron does not have. `platform.ts` is the object the shell
builds once per session that holds extensions (`ExtensionPlatform`); `message-router.ts` carries calls and events between
extension pages, service workers, the toolbar and the main process; `tab-record.ts` keeps the tabs, the windows and the tab
in front; `apis/` answers one namespace a file; `popup/` is the toolbar button's popup. `policy.ts` holds the questions the
browser answers, `types.ts` the shapes, and `messages.ts` the channel names, which the preloads import too. The other
halves are [`../../preload/extension-platform/`](../../preload/extension-platform/) (what an extension's page sees) and
[`../../preload/toolbar-actions/`](../../preload/toolbar-actions/) (the toolbar's buttons). The wiring into the shell is
[`../extensions/`](../extensions/README.md). Why it is shaped so: [`DESIGN.md`](DESIGN.md).

**What it depends on.** `electron`, Node's builtins, and `@types/chrome` for shapes. Nothing else of Orivon.

**What it must never import.** [`../extensions/`](../extensions/), [`../shell/`](../shell/), [`../../broker/`](../../broker/)
and [`../../renderer/`](../../renderer/): the shell reaches the platform through its methods, host callbacks and
`setExtensionPolicy`, never the other way round.

**Tied to Electron** (Rule 5): it is built on Electron's sessions, views and IPC. The decisions are pure functions, so their
tests need no browser.
