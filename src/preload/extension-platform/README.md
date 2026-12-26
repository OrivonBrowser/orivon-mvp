# `src/preload/extension-platform/`: `chrome.*` in an extension's pages and workers

**What lives here.** `install.ts` (where it installs: an extension's own page or worker, never a manifest
sandbox page), `bridge.ts` (the preload's half: one call and the event subscriptions) and `world/`, the
scripts run in the page's own realm. Tied to Electron.

**What it depends on.** `electron`, [`../../main/channels.ts`](../../main/channels.ts),
[`../../main/extension-platform/messages.ts`](../../main/extension-platform/messages.ts) and the type
`Crx` of [`../extension-apis/`](../extension-apis/).

**What it must never import.** Anything else of `src/main/`, `src/broker/`; and no module at all from a
script in `world/` but types.

## Design notes

Every script of `world/` is one function sent as source text, so it uses nothing outside its own body:
`tests/self-contained.test.ts` rebuilds each from its text. The order is `core.ts` (which leaves
`globalThis.__crx`), the namespaces, Orivon's own (`../extension-apis/`), then `close.ts`, which removes
`__crx` and the bridge, mirrors `chrome` onto `browser`, and locks and freezes `chrome` (the devtools
page is left unfrozen).

The bridge may outlive setup in the page, so it holds the extension's id itself and offers nothing but a
call and event listening. The main process checks every message.

A call answers `undefined` when main refuses it; the calls of Orivon's own namespaces reject with main's
words. Managed storage is empty and read-only; `storage.sync` is `storage.local`.
