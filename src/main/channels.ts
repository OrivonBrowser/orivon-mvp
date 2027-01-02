// IPC channel names shared across a preload/main trust boundary -- previously
// the same two literals typed three times under different constant names,
// which a rename on either side could silently desynchronise
// (code-guidelines.md Rule 3).
//
// CONTROL_CHANNEL below is broker's, added on the same terms: src/preload/
// README.md forbids preload/app.ts importing anything under src/broker/, so
// the channel name it shares with src/broker/transport/ipc.ts has nowhere
// else neutral to live.

import type { ResponseEnvelope } from '../contracts/ipc.js'

/** Main -> chrome view: a command for the chrome itself to carry out, such as focusing the address bar. */
export const SHELL_EVENT_CHANNEL = 'orivon-shell:event'

/** Chrome view -> main: tab commands (newTab, closeTab, navigate, ...). See ./shell/chrome-ipc.ts. */
export const COMMAND_CHANNEL = 'orivon-shell:command'

/** Main -> chrome view: pushed tab state. See ./window.ts. */
export const STATE_CHANNEL = 'orivon-shell:state'

/** New-tab dashboard -> main: fetch bookmarks, or navigate the calling
 * tab. A separate channel from COMMAND_CHANNEL on purpose -- more than
 * one dashboard tab can exist at once, so its sender check (per call,
 * against the frame's own URL) is a different shape than the chrome
 * view's single-webContents identity check. See ./newtab/newtab-ipc.ts. */
export const NEWTAB_COMMAND_CHANNEL = 'orivon-newtab:command'

/** Main -> a new-tab page: its picture changed, so it asks for it again. */
export const NEWTAB_BACKGROUND_CHANGED_CHANNEL = 'orivon-newtab:background-changed'

/** Main -> a new-tab page: the widgets the person added changed, so it asks for the list again. */
export const NEWTAB_WIDGETS_CHANGED_CHANNEL = 'orivon-newtab:widgets-changed'

/** Main -> a new-tab page: how bright its picture is drawn changed, so it asks for the number again. */
export const NEWTAB_BRIGHTNESS_CHANGED_CHANNEL = 'orivon-newtab:brightness-changed'

/** Main -> a new-tab page: the release its update button names changed, or went, so it asks for it again. */
export const NEWTAB_UPDATE_CHANGED_CHANNEL = 'orivon-newtab:update-changed'

/** Main -> a new-tab page: the mode its search box searches in, or an engine it shows, changed, so it asks for them again. */
export const NEWTAB_SEARCH_CHANGED_CHANNEL = 'orivon-newtab:search-changed'

/** Main to a new tab: the person's featured apps were arranged in another tab. The page asks for them again. */
export const NEWTAB_FEATURED_CHANGED_CHANNEL = 'orivon-newtab:featured-changed'

// APPEND POINT: one const per channel, newest last.

/** Ordinary tab -> broker: orivon.app.manifest/grants and orivon.fs.readFile/
 * writeFile. See ../broker/transport/ipc.ts. */
export const CONTROL_CHANNEL = 'orivon:control'

/**
 * The `timeoutMs` of a CONTROL_CHANNEL request whose page sets no clock of its own: the request waits for a person, a wallet or a disk, and what ends it is
 * on the broker's side (the person's answer, the deadline of the function it reaches, the page leaving). Only the methods
 * `mayCarryNoBudget` lists may send it (../broker/transport/control-methods.ts); on any other it makes the envelope malformed.
 */
export const NO_BUDGET = Number.POSITIVE_INFINITY

/** Broker -> ordinary tab, one-way: delivers a socket's dedicated
 * MessageChannelMain port via WebFrameMain.postMessage, tagged with the
 * handle id CONTROL_CHANNEL's net.connect response also carries. Never a
 * request/reply pair like CONTROL_CHANNEL -- the port itself is the payload
 * that cannot travel over ipcMain.handle/ipcRenderer.invoke. See
 * ../broker/transport/ipc.ts and ../broker/transport/relay/port-pump.ts. */
export const PORT_CHANNEL = 'orivon:port'

/** Ordinary tab -> broker: orivon.fs.readFileSync (ADR-0016), over
 * ipcRenderer.sendSync/ipcMain.on's event.returnValue -- never
 * ipcMain.handle/ipcRenderer.invoke's Promise, so this stays a separate
 * channel from CONTROL_CHANNEL rather than a method name on it (mixing the
 * two reply mechanisms on one channel would make a handler's own code the
 * only thing distinguishing which shape a given message expects). See
 * ../broker/transport/sync-fs.ts. */
export const SYNC_CONTROL_CHANNEL = 'orivon:control-sync'
/** What a synchronous call answers: the ticket the page's next one must show, and the call's own answer unless its ticket was not the one given last (../broker/transport/sync-turns.ts). */
export interface SyncTurn { readonly ticket: string, readonly answer?: ResponseEnvelope<unknown> }

/** The Available networks popup's own WebContentsView -> main: the cards
 * and the switches (`./networks/networks-ipc.ts`). A separate channel from
 * COMMAND_CHANNEL: this is its own popup view, not the chrome view, so its
 * sender check is against ITS OWN webContents identity, never chrome's. */
export const NETWORKS_COMMAND_CHANNEL = 'orivon-networks:command'

/** Ordinary tab -> main: reports a `<link rel="orivon-manifest">` hint's
 * href, seen at most once per navigation (src/preload/manifest-hint.ts).
 * One-way, fire-and-forget, like PORT_CHANNEL -- main derives the origin
 * from event.senderFrame itself (../broker/policy/origin.ts), never from
 * this payload, and decides independently whether to install anything
 * (src/main/manifest-hint.ts, src/main/app-install.ts). */
export const MANIFEST_HINT_CHANNEL = 'orivon-loader:manifest-hint'

/** Ordinary tab -> main: what the page's login forms report (src/preload/form-watch.ts): that the page is
 * there, which fields it has, which one was focused, and a submitted credential. One-way. Main derives the
 * origin from `event.senderFrame`, never from the payload, and answers only the top frame of a tab. */
export const FORM_WATCH_CHANNEL = 'orivon-forms:watch'

/** A registered app's tab -> main: a browser key the app left unhandled, as `{ command }` (src/preload/page-keys.ts).
 * One-way. Main accepts only a listed command, only from the top frame of the tab in front, and runs it on that tab's window
 * (src/main/shortcuts/page-key-ipc.ts). */
export const PAGE_KEY_CHANNEL = 'orivon-shortcuts:page-key'

/** Main -> an ordinary tab's top frame: whether the watcher may act, and the account a person chose in
 * Orivon's own chooser. A page cannot send on it; the watcher writes the values into its own fields. */
export const FORM_FILL_CHANNEL = 'orivon-forms:fill'

/** The site-info popup's own WebContentsView -> main: the current site's
 * capability switches, its Web3 Score evidence, and its Cookies and site
 * data page (`./permissions/site-info-ipc.ts`). A separate channel from
 * NETWORKS_COMMAND_CHANNEL -- two independent popup views, each its own
 * webContents identity, opened at different toolbar icons and never both
 * at once (`./permissions/popover-view.ts`). */
export const SITE_INFO_COMMAND_CHANNEL = 'orivon-site-info:command'

/**
 * Main to the Available networks popup only: the cards, sent whenever a node changes and every two seconds for the
 * figures, while the popup is open, so the page never polls.
 */
export const NETWORKS_CHANGED_CHANNEL = 'orivon-networks:changed'

/** The wallet popover's own WebContentsView -> main: its view, a copy, an account or network choice, and the buttons that lead into the wallet page (`./wallet/wallet-popover-ipc.ts`). Its own channel and its own sender check, as the Available networks popup has. */
export const WALLET_POPOVER_COMMAND_CHANNEL = 'orivon-wallet-popover:command'

/** Main to the wallet popover only: its view again, sent when a balance lands, while the popover is open. */
export const WALLET_POPOVER_CHANGED_CHANNEL = 'orivon-wallet-popover:changed'

/**
 * A page an app shows inside itself -> main (ADR-0039): the shell's own
 * preload in that page asks for the script its app set with
 * `orivon.web.setEmbedScript`, over `ipcRenderer.sendSync`, so the script
 * runs before the page's own code. Main answers from the guest's own
 * identity (`event.sender`, a webview guest, and the app tab that hosts
 * it), never from anything in the payload. See `src/main/embed/`.
 */
export const EMBED_SCRIPT_CHANNEL = 'orivon-embed:page-script'

/**
 * An internal page (Settings, History, ...) -> main: `{ domain, command }`.
 * One channel for all of them; which domains a page may reach is decided per
 * call in `./pages/internal-ipc.ts`, never by the page.
 */
export const INTERNAL_COMMAND_CHANNEL = 'orivon-internal:command'

/** An overlay's own WebContentsView -> main: `{ type: 'ready' | 'request' | 'size' | 'close' }`. See ./overlays/overlay-ipc.ts. */
export const OVERLAY_COMMAND_CHANNEL = 'orivon-overlay:command'

/** Main -> an overlay's own view: `{ type: 'show', payload }` on a warm view's every later show, and `{ type: 'event', event }` from `overlays.send`. */
export const OVERLAY_EVENT_CHANNEL = 'orivon-overlay:event'

/** The split backdrop's own view -> main: the divider being dragged or reset. See ./shell/split-frame.ts. */
export const SPLIT_FRAME_CHANNEL = 'orivon-split:command'

/** Main -> the split backdrop: what to draw. */
export const SPLIT_STATE_CHANNEL = 'orivon-split:state'

/** Main -> an internal page: `{ topic, payload }`, for changes made elsewhere while the page is open. */
export const INTERNAL_EVENT_CHANNEL = 'orivon-internal:event'

/** Main -> an extension service worker, once it first reaches 'running':
 * asks whether the platform's chrome.tabs/chrome.windows/chrome.action
 * actually arrived (extension-sw-preload-recovery.ts's own header). The
 * worker's own preload (src/preload/extension-sw-verify.ts) answers on
 * EXTENSION_SW_HEALTH_REPLY_CHANNEL below -- both names live here, rather
 * than in main/extensions/, so the preload script can name them without
 * importing anything under src/main/ but this file (src/preload/README.md's
 * own rule). */
export const EXTENSION_SW_HEALTH_CHECK_CHANNEL = 'orivon-extension-sw-health-check'

/** Extension service worker -> main: the boolean answer to the check above. */
export const EXTENSION_SW_HEALTH_REPLY_CHANNEL = 'orivon-extension-sw-health-reply'

/**
 * An app tab -> main: ask for a connection to this app's child host
 * (ADR-0046), fire-and-forget like MANIFEST_HINT_CHANNEL above -- main
 * derives the origin from `event.senderFrame` itself, refuses a tab that is
 * not a registered app, and delivers the port on
 * `CHILD_HOST_PORT_CHANNEL` below rather than as this call's own reply,
 * since a `MessagePortMain` cannot cross as an `ipcRenderer.invoke` result.
 * See `src/main/children/`.
 */
export const CHILD_HOST_CONNECT_CHANNEL = 'orivon-children:connect'

/** The same preload -> main, `ipcRenderer.invoke`: whether the connect this frame sent is still to be answered. A host can take
 * long to start on a busy computer, so the page waits without a limit and asks this now and then, for an answer that was lost. */
export const CHILD_HOST_ANSWERS_CHANNEL = 'orivon-children:answers'

/** Main -> the requesting app tab, one-way: delivers the page's own end of
 * the `MessageChannelMain` a child-host connection uses, via
 * `WebFrameMain.postMessage` -- `PORT_CHANNEL`'s own pattern, a separate
 * channel since this one carries no handle id to tag the delivery with. */
export const CHILD_HOST_PORT_CHANNEL = 'orivon-children:page-port'

/** Main -> the hidden child host itself (never a page): delivers one page's
 * own end of the per-page `MessageChannelMain` (`src/main/children/
 * child-host.ts`'s `postPagePort`), over `WebFrameMain.postMessage` on the
 * host's own `mainFrame` -- the host's preload (`src/preload/child-host.ts`)
 * is the only listener. */
export const CHILD_HOST_PAGE_CHANNEL = 'orivon-children:host-page'

/** The hidden child host's own preload -> main, fire-and-forget, once its
 * `orivon` and its `ChildHost` relay both exist: `child-host.ts`'s `build()`
 * waits for this before ever handing a page a port, so a preload
 * that threw partway through (the sandboxed-bundling faults `src/preload/
 * README.md` measures) is caught and its host closed, never left running
 * with no `orivon:child-host:page` listener at all (W2). */
export const CHILD_HOST_READY_CHANNEL = 'orivon-children:host-ready'

/** A `chrome-extension://` frame's own preload (the extension preload)
 * -> main, synchronous (`ipcRenderer.sendSync`/
 * `event.returnValue`): is THIS frame one of its own extension's manifest
 * `sandbox.pages`? Real Chrome gives such a page no `chrome.*` at all
 * (extensions put untrusted code there precisely because it cannot reach
 * extension APIs); this is what the preload asks, before deciding whether
 * to inject any, so a sandboxed page's own document_start script never
 * sees one even briefly. Main derives the answer entirely from
 * `event.senderFrame`'s own URL (never a payload) --
 * `src/main/extensions/extension-sandbox-page-query.ts`. */
export const EXTENSION_SANDBOX_PAGE_QUERY_CHANNEL = 'orivon-extensions:sandbox-page-query'

/** Main -> an app's page: a shown page asked for a window or started a download (ADR-0047). The page's preload turns it into an event on the `<webview>` element. */
export const EMBED_EVENT_CHANNEL = 'orivon-embed:event'

/** A page's `alert`, `confirm` or `prompt`, from the wrapper a tab's preload puts over them: a synchronous send from any frame of the tab, answered by main once the person has. */
export const PAGE_DIALOG_CHANNEL = 'orivon-page-dialog'
/** A page's `window.print()`, asking synchronously whether it may print: a page held for a window may not. */
export const PAGE_PRINT_CHANNEL = 'orivon-page-print'

/** A top frame's preload -> main, `ipcRenderer.invoke`: `{ name }`, the name a page gave `navigator.permissions.query` when the engine read it as denied. Main answers `granted`, `denied`, `prompt` or null from the sender's own frame (src/main/sessions/permission-query-ipc.ts). */
export const PERMISSION_QUERY_CHANNEL = 'orivon-permission-query'

/** A top frame's preload -> main, `ipcRenderer.invoke`: `{ adapter }`, whether Chromium gave the page's `requestAdapter()` an adapter. Main answers `true` only when the page may have it, from the sender's own frame (src/main/site-settings/webgpu-ask-ipc.ts). */
export const WEBGPU_ASK_CHANNEL = 'orivon-webgpu-ask'

/** A Web3site tab's preload -> main, `ipcRenderer.send`: one word counted for the report, a session made or how a prompt through `LanguageModel` ended (`src/main/diagnostics/prompt-api-hook.ts`). No site, model or content goes with it. */
export const PROMPT_API_COUNT_CHANNEL = 'orivon-prompt-api-count'

/** Main -> a tab's top frame: `hidden`, a boolean, whether the tab is out of the person's sight (behind another tab, or its window minimized or hidden). The ordinary-tab preload turns it into the page's `document.visibilityState` and a `visibilitychange` event (src/preload/page-visibility.ts). */
export const TAB_VISIBILITY_CHANNEL = 'orivon-tab:visibility'

/** A drop catcher's view -> main: where a dragged tab is over the page, and where it was dropped (src/main/shell/drop-catcher.ts). */
export const DROP_CATCHER_CHANNEL = 'orivon-drop-catcher:report'

/** The one data type a dragged tab carries, holding a random nonce and nothing else: a page under a drag is told which types it holds, so the tab's id or address never goes in. Chrome and catcher both match on it. */
export const TAB_DRAG_TYPE = 'application/x-orivon-tab-drag'

/** The chrome view's launch argument when tabs are dragged by the browser's own drag and drop (src/main/shell/local-pointer.ts decides). The shell preload reads it into `nativeTabDragType`. */
export const NATIVE_TAB_DRAG_ARGUMENT = '--orivon-native-tab-drag'

/** A tab's preload -> main, `ipcRenderer.invoke`: `{ type: 'pick', audio, hints, activation }` when the page calls `getDisplayMedia`, answered once the person has picked (src/main/display-capture/display-ipc.ts). */
export const DISPLAY_CAPTURE_PICK_CHANNEL = 'orivon-display-capture:pick'

/** A tab's preload -> main, one-way: `{ type: 'arm' | 'called' | 'received' | 'failed' | 'tracks-ended', nonce, ... }`, the steps that tell the permission gate which request is the preload's own call, whether that call got the stream, and when the tracks it handed out have ended. Main derives the tab and frame from `event.senderFrame`. */
export const DISPLAY_CAPTURE_CHANNEL = 'orivon-display-capture:report'

/** Main -> a tab's top frame: `{ nonce }`, stop every track handed out for that share and tell the page they ended. */
export const DISPLAY_CAPTURE_STOP_CHANNEL = 'orivon-display-capture:stop'

/** Main -> a tab's top frame: `{ devices: Array<[vendorId, productId, productName]> }`, the USB HID devices the person just allowed for this page; the tab preload tells the page's `navigator.hid` each one has connected (src/preload/hid-announce.ts). */
export const HID_ANNOUNCE_CHANNEL = 'orivon-hid:announce'

/** A sealed integration host's preload -> main, one-way, once its document is the declared entry and `window.orivonIntegration` stands: the host may now be handed its channel (src/main/integration-host/host-view.ts). */
export const INTEGRATION_HOST_READY_CHANNEL = 'orivon-integration-host:ready'

/** Main -> a sealed integration host's main frame: delivers the host's one end of its channel as a transferred port, over `WebFrameMain.postMessage`; the host's preload (src/preload/integration-host-start.ts, in both of them) is the only listener. */
export const INTEGRATION_HOST_PORT_CHANNEL = 'orivon-integration-host:port'

/** Main -> the main frame of a page that runs hosts as Workers: starts the Worker of one, with the host's one end of its channel as a transferred port (src/preload/integration-shared-host.ts is the only listener). */
export const INTEGRATION_SHARED_START_CHANNEL = 'orivon-integration-shared:start'

/** Main -> the same frame: ends the Worker of one host. */
export const INTEGRATION_SHARED_END_CHANNEL = 'orivon-integration-shared:end'

/** That page's preload -> main: what became of one host's Worker, and the warnings it wrote. */
export const INTEGRATION_SHARED_REPORT_CHANNEL = 'orivon-integration-shared:report'

/** Main -> a package's own page: delivers the one end of its calling channel as a transferred port, over `WebContents.postMessage`; the page's preload (src/preload/integration-gui.ts) is the only listener. */
export const INTEGRATION_GUI_PORT_CHANNEL = 'orivon-integration-gui:port'

/** A package's own page -> main: an address its page asked to open in a new window, which the page's sandbox lets it open none of (src/main/integration-host/package-gui-links.ts). */
export const INTEGRATION_GUI_LINK_CHANNEL = 'orivon-integration-gui:link'

/** The launch argument that tells a package page's preload which document it is declared to run: the page's address. */
export const INTEGRATION_GUI_URL_ARGUMENT = '--orivon-integration-gui-url='

/** The launch argument that tells a sealed integration host's preload which document it is declared to run: the entry's address. */
export const INTEGRATION_HOST_ENTRY_ARGUMENT = '--orivon-integration-entry='

/** The launch argument that tells a sealed integration host's preload what its page may provide: JSON of each declared code with the functions the official module defines for the groups the page answers. */
export const INTEGRATION_HOST_PROVIDES_ARGUMENT = '--orivon-integration-provides='

/** The launch argument that names the package the integration of a page host belongs to, as the browser's record of the integration's address holds it: the one name a test build's value (`orivonIntegration.testValue`) is read under in that host (src/main/integration-host/host-view.ts). */
export const INTEGRATION_HOST_PACKAGE_ARGUMENT = '--orivon-integration-package='

/** The launch argument that gives a sealed integration host's preload the network of its type: set only for a host whose own declaration reaches the network and holds that reach (src/main/integration-host/host-view.ts). */
export const INTEGRATION_HOST_NET_ARGUMENT = '--orivon-integration-net'

/**
 * A sealed integration host's preload -> main, request and reply (`ipcRenderer.invoke`): the `net.*` calls of `orivonIntegration.net`,
 * in the envelope of CONTROL_CHANNEL. Answered on the host's own web contents, for the integration that host runs for and for no other
 * (src/main/integration-host/net-bridge.ts).
 */
export const INTEGRATION_HOST_NET_CHANNEL = 'orivon-integration-host:net'

/**
 * A sealed integration host's preload -> main, request and reply (`ipcRenderer.invoke`): the `secrets.*` calls of `orivonIntegration.secrets`,
 * in the envelope of CONTROL_CHANNEL. Registered on the web contents of every page host and answered for the integration that host runs for
 * and for no other, from its main frame only (src/main/integration-host/secrets-bridge.ts).
 */
export const INTEGRATION_HOST_SECRETS_CHANNEL = 'orivon-integration-host:secrets'

/** Main -> a sealed integration host's main frame: one socket's port, tagged with the handle id its `net.connect` reply carries; PORT_CHANNEL's counterpart for a host. */
export const INTEGRATION_HOST_NET_PORT_CHANNEL = 'orivon-integration-host:net-port'

/** The launch argument that gives a sealed integration host's preload `provideTunnel`: set only for a host whose own declaration is of type tunnel and holds that grant, so it also carries `INTEGRATION_HOST_NET_ARGUMENT` (src/main/integration-host/host-view.ts). */
export const INTEGRATION_HOST_TUNNEL_ARGUMENT = '--orivon-integration-tunnel'

/** The launch argument that tells a tunnel host's preload its declaration's `kinds` holds `udp`; it goes only beside `INTEGRATION_HOST_TUNNEL_ARGUMENT`. */
export const INTEGRATION_HOST_TUNNEL_DATAGRAMS_ARGUMENT = '--orivon-integration-tunnel-datagrams'

/** The launch argument that gives a sealed integration host's preload `agent.plan`: set only for a host whose registry row is an AI agent's, never from anything the page says (src/main/integration-host/host-view.ts). */
export const INTEGRATION_HOST_AGENT_ARGUMENT = '--orivon-integration-agent'

/** `orivonIntegration.native`: a host of a declaration that names programs asks the browser to start, read, write and end one. Answered for the integration the host runs for, from its main frame only. */
export const INTEGRATION_HOST_NATIVE_CHANNEL = 'orivon-integration-host:native'
/** The launch argument that gives a sealed integration host's preload `native`: set only for a page host whose own declaration names programs. */
export const INTEGRATION_HOST_NATIVE_ARGUMENT = '--orivon-integration-native'

/** Main -> a tunnel integration's host main frame: one tunnel stream's port, tagged with the stream id its `tunnel-open` carries (src/main/integration-host/tunnel-bridge.ts). */
export const INTEGRATION_HOST_TUNNEL_PORT_CHANNEL = 'orivon-integration-host:tunnel-port'

/** The launch argument that carries the glue and codes of a component's host document; set by main only, read by the host's preload. */
export const INTEGRATION_HOST_COMPONENT_ARGUMENT = '--orivon-integration-component='

/**
 * A component's host document -> main, request and reply (`ipcRenderer.invoke`): whether the integration holds its network now,
 * asked at each start of the component's Worker. Answered on the host's own web contents from the browser's record, for the
 * integration that host runs for (src/main/integration-host/component-egress.ts).
 */
export const INTEGRATION_HOST_EGRESS_CHANNEL = 'orivon-integration-host:egress'

/** Ordinary tab -> main, request and reply (`ipcRenderer.invoke`): a dev-only WebAuthn probe's create, get and cancel, answered as one JSON string by the probe authenticator (src/main/dev/webauthn-probe-authenticator.ts). Compiled out of an ordinary build. */
export const WEBAUTHN_PROBE_CHANNEL = 'orivon-dev:webauthn-probe'

/** The one channel an Account's panel in a confirmation speaks to the browser on (src/preload/integration-panel.ts): its calls, and the browser's notice that the confirmation is ending. */
export const INTEGRATION_PANEL_CHANNEL = 'orivon-integration-panel:message'

/** The launch argument that names the address a confirmation's panel was opened at; its preload exposes `orivonPanel` at that address only. */
export const INTEGRATION_PANEL_URL_ARGUMENT = '--orivon-panel-url='

/** An `<orivon-mark>` element's watcher in a tab's top frame tells main which subjects its page names and which mark a person pressed (`src/main/marks/`). */
export const MARK_WATCH_CHANNEL = 'orivon-marks:watch'
/** Main tells that watcher what to draw in each element, and when to pulse them. */
export const MARK_FEED_CHANNEL = 'orivon-marks:feed'

/** The one channel an AI agent's panel speaks to the browser on (src/preload/agent-panel.ts): its request to save files as a folder. */
export const AGENT_PANEL_CHANNEL = 'orivon-agent-panel:message'

/** The launch argument that names the address the agent's panel was opened at; its preload exposes `orivonAgentPanel` at that address only. */
export const AGENT_PANEL_URL_ARGUMENT = '--orivon-agent-panel-url='

/** Main -> a hidden storage-carry page: one end of the message channel to the other page, sent with the carry's nonce (src/main/storage-carry/). */
export const STORAGE_CARRY_PORT_CHANNEL = 'orivon-storage-carry:port'

/** What the storage-carry preload posts to its page with the port, before the carry's nonce: the page takes the port only when the message names its own nonce. */
export const STORAGE_CARRY_PORT_MESSAGE = 'orivon-storage-carry-port:'

/** Ordinary tab's top frame -> main: a service worker controls the document that just began, so the shell can tell a page its worker answered from one nothing answered. See ./sessions/worker-control.ts. */
export const WORKER_CONTROL_CHANNEL = 'orivon-worker-control:report'

/** An ordinary tab's top frame -> main, synchronous (`ipcRenderer.sendSync`), once as its document starts: the names pages find coins under, which the page's first script must find. The message holds nothing, and main answers from memory. See ./shell/page-doors-list.ts. */
export const PAGE_DOORS_CHANNEL = 'orivon-page-doors:list'

/** A top frame's preload -> main, synchronous, with nothing in it: what the page reads as `Notification.permission` where the engine says denied. Main answers `granted`, `denied`, `default` or null from the sender's own frame (src/main/sessions/notification-state-ipc.ts). */
export const NOTIFICATION_STATE_CHANNEL = 'orivon-notification:state'

/** A tab's page asks to come to the front after a click on its notification (preload/notification-focus.ts). */
export const NOTIFICATION_FOCUS_CHANNEL = 'orivon-notification:focus'
