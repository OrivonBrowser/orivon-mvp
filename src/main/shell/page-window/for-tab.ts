// The gate (./gate.ts) for one tab's page, with the shell's own parts behind it.
import { WebContentsView, type WebContents } from 'electron'
import { originFromUrl } from '../../../broker/policy/origin.js'
import { askQuestion } from '../question/ask-question.js'
import { routeForOpened } from '../held-route.js'
import { chooseLeave, leaveForOpen } from '../leaving-route.js'
import type { TabRecord } from '../tab-types.js'
import { createAppWindowGate, type GateRequest } from './gate.js'
import { openPageWindow } from './open-page-window.js'
import { loadForPage } from '../page-started-load.js'

/** `serves` prepares a view Chromium made as an app's tab would be (../tab-view.ts). */
export function appWindowFor (opener: WebContents, record: TabRecord, serves: (view: WebContentsView, url: string) => void): (request: GateRequest) => ReturnType<ReturnType<typeof createAppWindowGate>> {
  return createAppWindowGate({
    opener,
    applies: (openerUrl) => {
      const { services, broker, window } = record.host
      const origin = originFromUrl(openerUrl)
      return window !== undefined && services !== undefined && !services.kiosk && origin !== null && broker?.app.isRegisteredSync(origin) === true
    },
    ask: askQuestion,
    makeView: (options) => {
      // webPreferences again, not only webContents: adopting without them drops the preload (../popups.ts).
      const { webContents, webPreferences } = options
      return new WebContentsView({ ...(webContents === undefined ? {} : { webContents }), ...(webPreferences === undefined ? {} : { webPreferences }) })
    },
    openWindow: (content, features) => {
      const { services, window } = record.host
      if (services === undefined) return
      const from = opener.getURL()
      if ('view' in content) {
        serves(content.view, content.url)
        openPageWindow(services, window, content, features, record.tunnelChoice, routeForOpened(record, from))
        return
      }
      // The page may have sent its window on to an address outside its routed session while the person was asked about the window.
      const leave = leaveForOpen(record, from, content.url, record.partition)
      if (leave === undefined) { openPageWindow(services, window, content, features, record.tunnelChoice); return }
      void chooseLeave(opener, leave).then((choice) => {
        if (choice.kind === 'website') {
          const opened = record.host.openBlobTab(content.url, choice.partition, true, content.loadOptions, record.tunnelChoice)
          if (opened !== undefined) loadForPage(opened, content.openedBy, content.url)
        }
        else if (choice.kind !== 'cancel') openPageWindow(services, window, content, features, record.tunnelChoice)
      }).catch((error: unknown) => { console.error('[route] opening a window from a routed app failed:', error) })
    },
    asTab: (view, partition, url) => {
      serves(view, url)
      record.host.adoptPopup(view, partition, true, record.tunnelChoice, routeForOpened(record, opener.getURL()))
    }
  })
}
