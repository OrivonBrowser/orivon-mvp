// Registered in `./shell-installers.ts`: tells the routes what the shell's tabs know (the choice of the tab a request comes from, the
// tunnel a tab that shows a website sends it through), which `../route/` must not read off the tabs itself (ADR-0101).
import { webContents } from 'electron'
import { originFromUrl } from '../../broker/policy/origin.js'
import type { TunnelKind } from '../route/route-state.js'
import { noteTunnelledPage, tunnelOfContents, wayOfPage } from '../sessions/page-way.js'
import type { ShellInstaller } from './shell-installers.js'
import { choiceShowing, createOpenedThrough, kindShowing, tabsWithChoice, tunnelOfAsking } from './tab-tunnel-facts.js'
import { hasOwnPartition } from './app-session.js'
import { exposeTabTunnelForTests } from './tab-tunnel-test-hook.js'
import { setTabTunnelSource, tabRoutesMoved } from '../route/tab-tunnel.js'
import type { TabTunnelChoice } from '../route/tab-tunnel.js'

export const installTabTunnel: ShellInstaller = {
  name: 'tab-tunnel',
  install: (app, services) => {
    const openedThrough = createOpenedThrough()
    app.on('web-contents-created', (_event, contents) => {
      noteTunnelledPage(contents)
      // Deferred: the tab's record learns the address from a listener added after this one.
      const moved = (): void => { setImmediate(tabRoutesMoved) }
      const opened = (url: string): void => {
        const origin = contents.getType() === 'window' ? originFromUrl(url) : null
        if (origin !== null) openedThrough.opened(origin, wayOfPage(contents, origin))
      }
      // From the start of the load: Orivon asks about the website before its page is there. A redirect names the next one.
      contents.on('did-start-navigation', (details) => {
        if (!details.isMainFrame || details.isSameDocument) return
        opened(details.url)
        moved()
      })
      contents.on('did-navigate', moved)
      contents.on('did-redirect-navigation', (details) => { if (details.isMainFrame) opened(details.url) })
    })
    const tunnelAsking = (origin: string): TunnelKind | undefined => tunnelOfAsking(services.windows, origin, {
      showing: kindShowing(tabsWithChoice(services.windows), origin, hasOwnPartition),
      openedThrough: hasOwnPartition(origin) ? undefined : openedThrough.tunnelOf(origin),
      wayOf: wayOfPage
    })
    const choiceOfContents = (webContentsId: number): TabTunnelChoice | undefined => {
      const contents = webContents.fromId(webContentsId)
      if (contents === undefined || contents.isDestroyed()) return undefined
      const found = services.windows.findTab(contents)
      return found?.window.tabs.record(found.tabId)?.tunnelChoice
    }
    setTabTunnelSource({
      choiceOfContents,
      isInTab: (webContentsId) => {
        const contents = webContents.fromId(webContentsId)
        return contents !== undefined && !contents.isDestroyed() && services.windows.findTab(contents) !== null
      },
      choiceOfPage: (webContentsId) => tunnelOfContents(webContentsId) ?? choiceOfContents(webContentsId),
      kindShowing: tunnelAsking,
      choiceShowing: (origin) => tunnelAsking(origin) ?? choiceShowing(tabsWithChoice(services.windows), origin, hasOwnPartition)
    })
    exposeTabTunnelForTests({
      set: (tabId, choice) => {
        const owner = services.windows.all().find((window) => window.tabs.record(tabId) !== undefined)
        owner?.tabs.setTunnelChoice(tabId, choice)
        return owner !== undefined
      },
      choiceOf: (tabId) => services.windows.all().map((window) => window.tabs.record(tabId)?.tunnelChoice).find((choice) => choice !== undefined)
    })
  }
}
