// The process's one record of the sign-ins given to proxies, tied to the shell's tabs and the sign-in sheet, and how each kind of
// asker reaches it: a page or a host process by Electron's `login` event (login-handler.ts), a request of main's own by the `login`
// of `net.request`, a local node by its parent port.

import { app, session } from 'electron'
import type { WebContents } from 'electron'
import type { SignInAnswer, SignInAsk } from '../../protocols/local-node/protocol.js'
import { parseProxyAnswer } from '../route/name-relay/proxy-answer.js'
import { systemProxyFor } from '../route/system-proxy.js'
import { namesVerifierHost } from '../route/verifier-name-guard.js'
import { within } from '../route/within.js'
import type { ShellWindow } from '../shell/window-registry.js'
import { waitingPages } from '../verifier/waiting-pages.js'
import { challenges } from './auth-state.js'
import { requestSlot } from '../overlays/tab-slots.js'
import { raiseProxySheet } from './proxy-sheet.js'
import type { ProxyTab } from './proxy-sheet.js'
import { ProxySignIns } from './proxy-sign-ins.js'
import { loadOf } from './tab-load.js'

const askListeners = new Set<(asks: boolean) => void>()
const givenListeners = new Set<() => void>()

let findTab: (contents: WebContents) => { window: ShellWindow, tabId: string } | null = () => null

/** Called once the shell's windows exist; until then no tab waits, and nobody is asked. */
export function connectProxySignIns (find: typeof findTab): void {
  findTab = find
  waitingPages.onLeft((contents) => { proxySignIns.tabLeft((tab) => tab.contents === contents) })
}

const inFront = (tab: ProxyTab): boolean => tab.window.tabs.getState().activeTabId === tab.tabId

function waitingTab (besides?: ProxyTab): ProxyTab | undefined {
  const tabs = waitingPages.waiting().flatMap((contents): ProxyTab[] => {
    const found = contents === besides?.contents ? null : findTab(contents)
    return found === null ? [] : [{ ...found, contents }]
  })
  return tabs.find(inFront) ?? tabs[0]
}

export const proxySignIns: ProxySignIns<ProxyTab> = new ProxySignIns<ProxyTab>({
  waitingTab,
  inFront,
  raise: (tab, server, first, username, done) => raiseProxySheet({ challenges, ask: requestSlot, loadOf }, tab, server, first, username, done),
  changed: () => { for (const listener of askListeners) listener(proxySignIns.asks()) },
  given: () => { for (const listener of givenListeners) listener() },
  log: (line) => { console.info(`[auth] ${line}`) }
})

/** Whether a proxy asks Orivon's own requests for a sign-in nobody has given, each time that changes. */
export function onProxyAsks (listener: (asks: boolean) => void): void { askListeners.add(listener) }

/** The person signed in to a proxy. */
export function onProxySignedIn (listener: () => void): void { givenListeners.add(listener) }

const RESOLVE_MS = 2_000

/**
 * How the proxy at `host:port` is reached, as whoever sends `url` through it is told: Electron's event does not say. A proxy that
 * cannot be found among the answers counts as one reached in the clear, which an answer given over TLS is never sent to.
 */
export async function proxyTransport (url: string, host: string, port: number, contents?: WebContents): Promise<'http' | 'https'> {
  // A name the verifier serves is put to no proxy and no script of the system's.
  if (namesVerifierHost(url)) return 'http'
  const asks = [async () => await (contents?.session ?? session.defaultSession).resolveProxy(url), async () => await app.resolveProxy(url), async () => await systemProxyFor(url)]
  for (const ask of asks) {
    try {
      const answer = parseProxyAnswer(await within(ask(), RESOLVE_MS, 'the proxy settings did not answer'))
      const entry = answer.kind === 'proxies' ? answer.entries.find((one) => one.host.toLowerCase() === host.toLowerCase() && one.port === port) : undefined
      if (entry !== undefined) return entry.scheme === 'https' ? 'https' : 'http'
    } catch {
      // The next one is asked.
    }
  }
  return 'http'
}

/** A local node met a proxy that asks for a sign-in, one main itself had named to it. */
export async function signInForNode ({ proxy, kind, realm, stronger, tried }: SignInAsk): Promise<SignInAnswer> {
  return await proxySignIns.ask({ server: { transport: proxy.scheme, host: proxy.host, port: proxy.port, kind, realm }, from: 'node', knownOnly: stronger === true, ...(tried === undefined ? {} : { tried }) })
}
