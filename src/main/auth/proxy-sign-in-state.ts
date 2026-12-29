// The process's one record of the sign-ins given to proxies, tied to the shell's tabs and the sign-in sheet, and how each kind of
// asker reaches it: a page or a host process by Electron's `login` event (login-handler.ts), a request of main's own by the `login`
// of `net.request`, a local node by its parent port.

import { app, BaseWindow, net, session } from 'electron'
import type { WebContents } from 'electron'
import type { SignInAnswer, SignInAsk } from '../../broker/system-proxy/way.js'
import { systemOnlySession, systemProxyFor } from '../route/system-proxy.js'
import { namesVerifierHost } from '../route/verifier-name-guard.js'
import type { ShellWindow } from '../shell/window-registry.js'
import { DEFAULT_ENDPOINTS } from '../verifier/endpoints.js'
import { waitingPages } from '../verifier/waiting-pages.js'
import { challenges } from './auth-state.js'
import { requestSlot } from '../overlays/tab-slots.js'
import { raiseProxySheet } from './proxy-sheet.js'
import type { ProxyTab } from './proxy-sheet.js'
import { ProxySignIns } from './proxy-sign-ins.js'
import type { ProxyServer } from './proxy-sign-ins.js'
import { proxyTransport } from './proxy-transport.js'
import { tryAtProxy } from './proxy-trial.js'
import { loadOf } from './tab-load.js'

const askListeners = new Set<(asks: boolean) => void>()
const givenListeners = new Set<() => void>()
const renewListeners = new Set<() => void>()

let findTab: (contents: WebContents) => { window: ShellWindow, tabId: string } | null = () => null

const tabOf = (contents: WebContents): ProxyTab[] => {
  const found = contents.isDestroyed() ? null : findTab(contents)
  return found === null ? [] : [{ ...found, contents }]
}

/** Called once the shell's windows exist; until then no tab waits, and nobody is asked. */
export function connectProxySignIns (find: typeof findTab): void {
  findTab = find
  waitingPages.onCommitted((contents, waits) => { for (const tab of tabOf(contents)) proxySignIns.tabChanged(tab, waits) })
}

/** The person looks at the tab with these web contents now. */
export function noteTabShown (contents: WebContents): void {
  for (const tab of tabOf(contents)) proxySignIns.tabShown(tab, waitingPages.waiting().includes(contents))
}

/** The tab in front of its window, in the window the person uses; of every window while they use another program. */
function inFront (tab: ProxyTab): boolean {
  if (tab.window.tabs.getState().activeTabId !== tab.tabId) return false
  return tab.window.window.isFocused() || !BaseWindow.getAllWindows().some((window) => window.isFocused())
}

/** The last trial of an answer: the next waits for it, since each begins by ending every connection of the session they share. */
let lastTrial: Promise<unknown> = Promise.resolve()

export const proxySignIns: ProxySignIns<ProxyTab> = new ProxySignIns<ProxyTab>({
  waitingTab: (besides, others = []) => {
    const contents = new Set([...waitingPages.waiting(), ...others.map((tab) => tab.contents)])
    if (besides !== undefined) contents.delete(besides.contents)
    const tabs = [...contents].flatMap(tabOf)
    return tabs.find(inFront) ?? tabs[0]
  },
  same: (one, other) => one.contents === other.contents,
  inFront,
  raise: (tab, server, first, username, done) => raiseProxySheet({ challenges, ask: requestSlot, loadOf }, tab, server, first, username, done),
  attempt: (server, answer, url, moved) => {
    const through = systemOnlySession(url)
    if (through === undefined) return undefined
    const word = lastTrial.then(async () => await tryAtProxy(net, through, server, answer, url, moved))
    lastTrial = word
    return word
  },
  changed: () => { for (const listener of askListeners) listener(proxySignIns.asks()) },
  given: () => { for (const listener of givenListeners) listener() },
  renewed: () => { for (const listener of renewListeners) listener() },
  log: (line) => { console.info(`[auth] ${line}`) }
})

/** Whether a proxy asks Orivon's own requests for a sign-in nobody has given, each time that changes. */
export function onProxyAsks (listener: (asks: boolean) => void): void { askListeners.add(listener) }

/** The person signed in to a proxy. */
export function onProxySignedIn (listener: () => void): void { givenListeners.add(listener) }

/** An answer came or was dropped: a local node that keeps one asks again. */
export function onProxyAnswersChanged (listener: () => void): void { renewListeners.add(listener) }

/** How the proxy that met `url` is reached. A name the verifier serves is put to no proxy, so nothing is asked about one. */
export async function transportOf (url: string, host: string, port: number, contents?: WebContents): Promise<ProxyServer['transport']> {
  if (namesVerifierHost(url)) return 'unknown'
  return await proxyTransport(host, port, [
    async () => await (contents?.session ?? session.defaultSession).resolveProxy(url),
    async () => await app.resolveProxy(url),
    async () => await systemProxyFor(url)
  ])
}

/** A server main already asks the names of an integration behind a proxy of (`../route/names-over-https.ts`): the question of its connection names the proxy and no address, and the trial of an answer needs one. */
const NODE_REACHES = DEFAULT_ENDPOINTS.dnsOverHttps[0]

/** A local node met a proxy that asks for a sign-in, one main itself had named to it. */
export async function signInForNode ({ proxy, kind, realm, stronger, tried }: SignInAsk): Promise<SignInAnswer> {
  return await proxySignIns.ask({ server: { transport: proxy.scheme, host: proxy.host, port: proxy.port, kind, realm }, from: 'node', url: NODE_REACHES, knownOnly: stronger === true, ...(tried === undefined ? {} : { tried }) })
}
