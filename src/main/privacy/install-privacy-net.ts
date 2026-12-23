// Wires the network privacy controls once the settings are loaded: the header
// signals, third-party cookie blocking and HTTPS-only as handlers on the
// web-request owner of each session a website runs in (never on `session.webRequest`,
// which a second registration would silently replace), the warning sheet's
// wiring, the storage-access answer and secure DNS. A handler is on the owner only
// while a setting needs it, and still reads its setting per request: a change in
// Settings registers or removes it before the next request.
import { net } from 'electron'
import type { App } from 'electron'
import type { ShellInstaller } from '../shell/shell-installers.js'
import { isDevEthName } from '../dev/eth-resolver.js'
import { requestSlot } from '../overlays/tab-slots.js'
import { handlerWhileNeeded } from '../sessions/handler-while-needed.js'
import { webRequestOwnerFor } from '../sessions/web-request-owner.js'
import { reapplyAfterNetworkServiceRestart } from '../sessions/network-service-runner.js'
import { forEachWebsiteSession, websiteSessions } from '../sessions/website-sessions.js'
import { siteAsks } from '../sessions/site-asks.js'
import { upgradeTracker } from './https-fallback.js'
import { createFallbackSheets } from './https-fallback-runner.js'
import { httpsState } from './https-state.js'
import { createNetHandlers } from './net-handlers.js'
import { applySecureDns, configureResolver, effectiveSecureDns, needsResolverCall, reapplyResolver, secureDnsForcedOff } from './secure-dns.js'
import { onResolverHold, resolverHeld } from './resolver-hold.js'
import { PROBE_NAME, createQuad9Fallback, probeWithin } from './secure-dns-fallback.js'
import { askQuad9 } from './quad9-ask.js'
import { ownFetch } from '../route/own-requests.js'
import type { Quad9Fallback } from './secure-dns-fallback.js'
import type { SecureDnsValue } from './secure-dns.js'
import { createNat64 } from '../../broker/adapters/nat64.js'
import { createStorageAccessAsker } from './storage-access.js'
import { announceNetworkReturn } from '../verifier/ethereum-signals.js'

/** After the sign-in identity headers (order 0), before anything that must run last (RUN_LAST). */
const PRIVACY_ORDER = 20
const HTTPS_ORDER = 10

// WebSocket handshakes are included: they carry the cookies of their own host, so a third-party one is stripped like any request.
const WEB = { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }
const WEB_ADDRESS = (url: string): boolean => /^(https?|wss?):\/\//.test(url)
const PLAIN_ADDRESS = (url: string): boolean => url.startsWith('http://')

/** The default choice's Quad9-first logic on the real resolver: every session's host cache is dropped when Quad9 takes over again. */
function quad9FallbackFor (app: App): Quad9Fallback {
  const nat64 = createNat64()
  return createQuad9Fallback({
    translated: async () => await nat64() !== undefined,
    configure: (options) => { configureResolver(app, options) },
    probe: async (timeoutMs) => await probeWithin(async (host, options) => await net.resolveHost(host, options), PROBE_NAME, timeoutMs),
    ask: async (timeoutMs) => await askQuad9(ownFetch(async (url, init) => await net.fetch(url, init)), timeoutMs),
    clearCaches: async () => { await Promise.all(websiteSessions().map(async (target) => { await target.clearHostResolverCache() })) },
    online: () => net.online,
    reconnected: announceNetworkReturn,
    log: (line) => { console.log(line) },
    every: (task, ms) => {
      const timer = setInterval(task, ms)
      timer.unref()
      return () => { clearInterval(timer) }
    },
    after: (task, ms) => {
      const timer = setTimeout(task, ms)
      timer.unref()
      return () => { clearTimeout(timer) }
    }
  })
}

let answering: () => string = () => 'unknown'

/** Which DNS the sessions' lookups ask now, for a bug report: a fixed word. */
export function secureDnsAnswering (): string {
  return answering()
}

let chosen: () => SecureDnsValue = () => 'off'

/** The Secure DNS choice this run applies, whatever answers right now. */
export function secureDnsChoice (): SecureDnsValue {
  return chosen()
}

let history: () => { readonly forSeconds: number, readonly failedTries: number } | undefined = () => undefined

/** Since when Orivon's Quad9 check has had the answer come from where it does, and how often it failed; nothing while it does not run. */
export function secureDnsHistory (): { readonly forSeconds: number, readonly failedTries: number } | undefined {
  return history()
}

export const installPrivacyNet: ShellInstaller = {
  name: 'privacy-net',
  install: (app, services) => {
    const tracker = upgradeTracker
    const sheets = createFallbackSheets({ tracker, state: httpsState, windows: services.windows, requestSlot })
    const handlers = createNetHandlers({
      settings: services.settings,
      exemptions: httpsState.exemptions,
      tracker,
      isDevHost: isDevEthName,
      loopDetected: (contents, from) => {
        try { sheets.show(contents, { from, host: new URL(from).hostname }) } catch (error) { console.error('[privacy] could not show the secure-connection warning:', error) }
      }
    })

    const { settings } = services
    const blockingCookies = (): boolean => settings.get('privacy.cookies') === 'blockThirdParty'
    // The shared session and each session of its own a website gets: a website that moves into one keeps these.
    forEachWebsiteSession((target) => {
      const owner = webRequestOwnerFor(target)
      const wanted = [
        handlerWhileNeeded(
          () => settings.get('privacy.httpsOnly') === true,
          () => owner.onBeforeRequest(HTTPS_ORDER, { urls: ['http://*/*'], types: ['mainFrame'] }, PLAIN_ADDRESS, handlers.beforeRequest)
        ),
        handlerWhileNeeded(
          () => settings.get('privacy.doNotTrack') === true || blockingCookies(),
          () => owner.onBeforeSendHeaders(PRIVACY_ORDER, WEB, WEB_ADDRESS, handlers.beforeSendHeaders)
        ),
        handlerWhileNeeded(blockingCookies, () => owner.onHeadersReceived(PRIVACY_ORDER, WEB, WEB_ADDRESS, handlers.headersReceived))
      ]
      const syncHandlers = (): void => { for (const handler of wanted) handler.sync() }
      syncHandlers()
      settings.onChange(syncHandlers)
    })

    services.tabLifecycle.subscribe({
      tabCreated: (contents) => { sheets.watch(contents) },
      viewReplaced: (_old, contents) => { sheets.watch(contents) }
    })

    siteAsks.add(createStorageAccessAsker({
      blocking: () => services.settings.get('privacy.cookies') === 'blockThirdParty',
      isTab: (contents) => services.windows.findTab(contents) !== null
    }))

    const dns = (): SecureDnsValue => effectiveSecureDns(services.settings.get('privacy.secureDns'), services.settings.isDefault('privacy.secureDns'), secureDnsForcedOff())
    let quad9First: Quad9Fallback | undefined
    chosen = dns
    answering = () => {
      if (resolverHeld()) return 'system'
      const value = dns()
      if (value === 'off') return 'system'
      if (value !== 'quad9Fallback') return value
      const mode = quad9First?.mode()
      return mode === 'fallback' ? 'system-quad9-silent' : mode === 'translated' ? 'system-translated-network' : 'quad9'
    }
    history = () => {
      const seen = quad9First?.history()
      return seen === undefined ? undefined : { forSeconds: Math.round((Date.now() - seen.since) / 1000), failedTries: seen.failedTries }
    }
    const applyDns = (): void => {
      quad9First?.stop()
      quad9First = undefined
      // While the name relay is active none of Chromium's probes may reach the provider from this computer, so it asks this computer's DNS and Orivon's Quad9 check stays stopped; the setting applies again when the hold ends.
      if (resolverHeld()) {
        applySecureDns(app, 'off')
        return
      }
      const value = dns()
      if (value === 'quad9Fallback') {
        quad9First = quad9FallbackFor(app)
        quad9First.start()
      } else {
        applySecureDns(app, value)
      }
    }
    if (needsResolverCall(dns()) || resolverHeld()) applyDns()
    reapplyAfterNetworkServiceRestart('secure DNS', () => reapplyResolver(app))
    services.settings.onChange(({ key }) => { if (key === 'privacy.secureDns') applyDns() })
    onResolverHold(applyDns)
  }
}
