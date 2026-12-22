import { exposeOrivon } from './surface/orivon.js'
import { exposeFetchRoute } from './expose-fetch-route.js'
import { installDisplayCapture } from './display-capture.js'
import { installHidAnnounce } from './hid-announce.js'
import { exposeShimGlobals } from './expose-shim-globals.js'
import { exposeChildHostConnect } from './expose-child-host-connect.js'
import { exposeEthereum } from './expose-ethereum.js'
import { exposeNostr } from './expose-nostr.js'
import { exposeBitcoinProvider } from './expose-bitcoin.js'
import { exposeWebln } from './expose-webln.js'
import { exposePageDoors } from './expose-page-doors.js'
import { exposeLanguageModel } from './expose-language-model.js'
import { installEmbedEventRelay } from './embed-event-relay.js'
import { installFormWatch } from './form-watch.js'
import { installManifestHintWatcher } from './manifest-hint.js'
import { installMarkWatch } from './mark-watch.js'
import { installNavigationSource } from './navigation-source.js'
import { installNoDragRegions } from './no-drag-regions.js'
import { installPermissionQuery } from './permission-query.js'
import { installWebGpuAsk } from './webgpu-ask.js'
import { installWorkerControlReport } from './worker-control.js'
import { installPageKeys } from './page-keys.js'
import { installPageVisibility } from './page-visibility.js'
import { installSessionStorageHandoff } from './session-storage-handoff.js'
import { hideUserAgentDataOnSignInHosts } from './sign-in-identity.js'
import { installWebauthnProbe } from './surface/webauthn-probe.js'

/**
 * What every ordinary tab gets: `window.orivon` and everything that depends
 * on it. An extension's own page (a `chrome-extension:` tab) gets none of
 * it -- a tab's preload reaches such a page the same as any other, measured,
 * so without this gate it would receive `window.orivon` too.
 *
 * Shared by `app.ts` and `newtab.ts`'s own fallback branch (a dashboard tab
 * the user has navigated away from is an ordinary tab too).
 */
export function exposeOrdinaryTabSurface (): void {
  if (location.protocol === 'chrome-extension:') return
  // First, so no later installer's failure leaves the page with its drag regions: a press on its buttons reaches it.
  installNoDragRegions()
  // Google's sign-in hosts are shown Firefox's identity, which has no
  // navigator.userAgentData -- ./sign-in-identity.ts.
  hideUserAgentDataOnSignInHosts()
  // A test build launched with the passkey probe on answers the page's WebAuthn calls itself -- ./surface/webauthn-probe.ts.
  installWebauthnProbe()
  // A tab out of sight reads as hidden to its page, as in Chrome -- ./page-visibility.ts. Before everything that
  // exposes anything, so it is in place before any page script reads the state.
  installPageVisibility()
  // Notes what starts each of the page's navigations, for the referrer main sends when it moves the tab to another session.
  installNavigationSource()
  // Tells main a service worker controls this document: a navigation a worker answers reaches no web-request hook, and the
  // grants of an allowed site's page depend on it (./worker-control.ts).
  installWorkerControlReport()
  exposeOrivon()
  // ADR-0055, ADR-0061: the page's getDisplayMedia asks for Orivon's picker; this world arms the ticket and starts the
  // real call the wrapper makes in the page's world. A tab's page and a new-tab page that went to a site get it; an
  // extension's page and an embed do not.
  installDisplayCapture()
  // A page that checks `navigator.permissions.query` before it asks reads `prompt` for what it would be asked about,
  // not the engine's `denied` -- ./permission-query.ts.
  installPermissionQuery()
  // ADR-0106: a website's page asks for its WebGPU adapter through the person's answer for the site -- ./webgpu-ask.ts.
  installWebGpuAsk()
  // ADR-0068: tells the page's navigator.hid a device the person just allowed has connected. Idle until main sends.
  installHidAnnounce()
  // ADR-0046: lets a real app tab's page reach its app's child host, gated
  // on the app-tab flag. Must run AFTER exposeOrivon() and BEFORE
  // exposeFetchRoute(): its entries take their page-caller check from the
  // internal-net slot the first creates and the second releases.
  exposeChildHostConnect()
  // `window.ethereum` and the EIP-6963 announce, a compatibility shim over the codes (surface/ethereum.ts). Same order rule: it reads
  // the page-caller check from the internal-net slot once, here, before exposeFetchRoute() releases it. This function runs in a tab's
  // top frame only, and returns above for an extension's own page, so a frame or such a page never has a provider.
  exposeEthereum()
  // `window.nostr` (NIP-07), the same kind of shim over the NOSTR_0_1 code and under the same rules: the order, the top frame, no extension page.
  exposeNostr()
  // The Bitcoin provider a sats-connect dApp discovers (surface/bitcoin-provider.ts): same order rule, same top frames, same pages left out.
  exposeBitcoinProvider()
  // `window.webln`, whose one working method pays an invoice through the payment sheet (surface/webln.ts). Same order rule as the provider above.
  exposeWebln()
  // The names integrations declare (surface/page-doors.ts). After core's own names, which a door never takes; same order rule as they.
  exposePageDoors()
  // `LanguageModel`, the web's Prompt API over the person's models (surface/language-model.ts): a secure page's top frame, a website's or a Web3site's, under the same order rule.
  exposeLanguageModel()
  // ADR-0017: routes this tab's own fetch(), XMLHttpRequest and
  // EventSource through orivon.net for a registered app's granted hosts.
  // Must run AFTER exposeOrivon() -- it depends on window.orivon already
  // existing in the main world.
  exposeFetchRoute()
  // A151: installs orivon-node-shim's process/setImmediate/clearImmediate
  // for a real app tab, gated on the identical --orivon-app-tab flag
  // exposeFetchRoute() reads -- see expose-shim-globals.ts's own header.
  exposeShimGlobals()
  // S4-2: the discovery trigger. Order relative to the calls above does
  // not matter -- this never touches window.orivon, only the DOM and
  // ipcRenderer.
  installManifestHintWatcher()
  // Saving and filling passwords: inert until main says the vault can keep logins, and it
  // exposes nothing to the page. Never reaches a subframe.
  installFormWatch()
  // A Web3site's `<orivon-mark>` elements, drawn by the browser: inert until main says, and it exposes nothing to the page. Never reaches a subframe.
  installMarkWatch()
  // A registered app's Ctrl+F that the app did not use: the browser's find bar opens. Exposes nothing.
  installPageKeys()
  // ADR-0047: the popups and downloads of a page this tab shows in a
  // <webview>, told to the element. Idle until main sends.
  installEmbedEventRelay()
  // A view built to receive its tab's sessionStorage writes it before the page's first script, and any top frame answers a read of it
  // (./session-storage-handoff.ts). Synchronous, so it is in place before the page's own scripts whatever its place here.
  installSessionStorageHandoff()
}
