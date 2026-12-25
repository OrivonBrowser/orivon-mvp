# `src/main/embed/`: the pages an app shows inside itself

**What lives here.** ADR-0039's Electron half. `embed-guard.ts`: the decisions, with no
`electron` import: what a `<webview>`'s preferences and attributes become whatever the app
wrote, which `persist:embed-` partition its pages live in, and whether a document request
inside a shown page may proceed under the app's live `web.embed` grant. `embed-events.ts`: what
the app is told of a window a shown page asked for and a download it started (ADR-0047), built
from what Electron reports, with no `electron` import. `guest-methods.ts`: what the element's own methods may
carry to the shown page, put on each guest before the app can call one. `embed-host.ts`:
what Electron calls: `will-attach-webview` (refuse an app with no grant and a page whose way out cannot be told, rewrite the rest)
and `did-attach-webview` (register the guest with the broker so a revoke closes it, deny its
popups and tell the app of each, forget it when it goes) on every `WebContents`, and each embed
partition's session (every download cancelled and told to the app, every document request judged
fresh). `embed-subsystem.ts`: registers the
host, and answers `EMBED_SCRIPT_CHANNEL`, the one thing a shown page's preload
(`src/preload/embed.ts`) asks: which script its app set with `orivon.web.setEmbedScript`. A document under a local pattern
(`http://*.localhost:<port>`, `ADR-0047`) loads only while `broker.embed.holdsListenerSync`
says the embedding app itself holds a listener on that port; the guard resolves no name for it.

**What it depends on.** `electron`; [`../../broker/`](../../broker/) (`broker-contracts.ts`
types, `policy/embed-origin.ts`'s document gate, `policy/address.ts`'s address classes, `policy/origin.ts`, `grants/origin-hash.ts`);
[`../dev/dev-mode.ts`](../dev/dev-mode.ts) (DevTools in a guest, developer mode only);
[`../site-settings/tab-interaction.ts`](../site-settings/tab-interaction.ts) (the person's last input in the app's tab, which a paste needs);
[`../shell/page-dialogs.ts`](../shell/page-dialogs.ts) (a shown page's `alert`, `confirm` and `prompt`, asked in the app's own tab with the shown page's origin, from Electron's own dialog event on the guest);
[`../../protocols/builtin.ts`](../../protocols/builtin.ts) (which hostnames route to the
verifier) and [`../verifier/partition.ts`](../verifier/partition.ts) (the same partition-stamp
rule the default session applies, reused rather than copied -- it imports nothing itself, so
this stays clear of `electron` and `src/loader/`) and [`../verifier/verifier-access.ts`](../verifier/verifier-access.ts) (a guest's document request to a host the verifier serves waits for the verifier host, which sleeps when unused), [`../route/name-relay/pinned-endpoint.ts`](../route/name-relay/pinned-endpoint.ts) (`relayLookup`: while the name relay runs, the A286 check judges the addresses the relay's lookup found, never this computer's resolver), [`../route/verifier-name-guard.ts`](../route/verifier-name-guard.ts) (a request for such a host is cancelled when the guest's session would send it to a proxy, unless the app is routed) and [`../sessions/network-service-hold.ts`](../sessions/network-service-hold.ts) (a guest's request waits there while Chromium's network service is replaced and its settings are sent again; it imports no Electron), [`../sessions/local-node-ports.ts`](../sessions/local-node-ports.ts) with [`../verifier/loopback-port.ts`](../verifier/loopback-port.ts) (the ports of Orivon's own nodes, which no shown page may request: the embed session's listener replaces the gate's own, so it asks the gate's question); the top-level `channels.ts` and `registry.ts`.

**What it must never import.** [`../../renderer/`](../../renderer/) code (the repo-wide rule),
and nothing under [`../../loader/`](../../loader/): a shown page is another site's document,
never a pinned bundle, and nothing about serving one applies to it.

**Owner stream.** `shell`; ADR-0039, ADR-0047.

Why it works this way: [`DESIGN.md`](DESIGN.md).
