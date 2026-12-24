// Registered in `./shell-installers.ts`: tells the routes what the shell's tabs know (the choice of the tab a request comes from, the
// tunnel a tab that shows a website sends it through), which `../route/` must not read off the tabs itself (ADR-0101).
import { webContents } from 'electron'
import { originFromUrl } from '../../broker/policy/origin.js'
import { wayOfPage } from '../sessions/page-way.js'
import type { ShellInstaller } from './shell-installers.js'
import { createOpenedThrough, kindShowing, tabsWithChoice, tunnelOfAsking } from './tab-tunnel-facts.js'
import { hasOwnPartition } from './app-session.js'
import { exposeTabTunnelForTests } from './tab-tunnel-test-hook.js'
import { setTabTunnelSource } from '../route/tab-tunnel.js'

export const installTabTunnel: ShellInstaller = {
  name: 'tab-tunnel',
  install: (app, services) => {
    const openedThrough = createOpenedThrough()
    app.on('web-contents-created', (_event, contents) => {
      if (contents.getType() !== 'window') return
      const opened = (url: string): void => {
        const origin = originFromUrl(url)
        if (origin !== null) openedThrough.opened(origin, wayOfPage(contents, origin))
      }
      // From the start of the load: Orivon asks about the website before its page is there. A redirect names the next one.
      contents.on('did-start-navigation', (details) => { if (details.isMainFrame && !details.isSameDocument) opened(details.url) })
      contents.on('did-redirect-navigation', (details) => { if (details.isMainFrame) opened(details.url) })
    })
    setTabTunnelSource({
      choiceOfContents: (webContentsId) => {
        const contents = webContents.fromId(webContentsId)
        if (contents === undefined || contents.isDestroyed()) return undefined
        const found = services.windows.findTab(contents)
        return found?.window.tabs.record(found.tabId)?.tunnelChoice
      },
      kindShowing: (origin) => tunnelOfAsking(services.windows, origin, {
        showing: kindShowing(tabsWithChoice(services.windows), origin, hasOwnPartition),
        openedThrough: hasOwnPartition(origin) ? undefined : openedThrough.tunnelOf(origin),
        wayOf: wayOfPage
      })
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
