// Registered in `./shell-installers.ts`: tells the routes what the shell's tabs know (the choice of the tab a request comes from, the
// tunnel a tab that shows a website sends it through), which `../route/` must not read off the tabs itself (ADR-0101).
import { webContents } from 'electron'
import type { ShellInstaller } from './shell-installers.js'
import { choiceShowing, choicesShowing, kindShowing, shownTabs, tabsWithChoice } from './tab-tunnel-facts.js'
import { hasOwnPartition } from './app-session.js'
import { exposeTabTunnelForTests } from './tab-tunnel-test-hook.js'
import { setTabTunnelSource, tabRoutesMoved } from '../route/tab-tunnel.js'

export const installTabTunnel: ShellInstaller = {
  name: 'tab-tunnel',
  install: (app, services) => {
    // A tab that goes to a website can change the way that website's sockets must go, in every tab of it.
    app.on('web-contents-created', (_event, contents) => {
      // Deferred: the tab's record learns the address from a listener added after this one.
      const moved = (): void => { setImmediate(tabRoutesMoved) }
      contents.on('did-start-navigation', (details) => { if (details.isMainFrame && !details.isSameDocument) moved() })
      contents.on('did-navigate', moved)
    })
    setTabTunnelSource({
      choiceOfContents: (webContentsId) => {
        const contents = webContents.fromId(webContentsId)
        if (contents === undefined || contents.isDestroyed()) return undefined
        const found = services.windows.findTab(contents)
        return found?.window.tabs.record(found.tabId)?.tunnelChoice
      },
      kindShowing: (origin) => kindShowing(tabsWithChoice(services.windows), origin, hasOwnPartition),
      choiceShowing: (origin) => choiceShowing(tabsWithChoice(services.windows), origin, hasOwnPartition),
      // The tabs with a choice are looked at first: this is asked per datagram, and most of the time there is none.
      choicesShowing: (origin) => kindShowing(tabsWithChoice(services.windows), origin, hasOwnPartition) === undefined ? undefined : choicesShowing(shownTabs(services.windows), origin)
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
