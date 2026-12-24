// The gate (./gate.ts) for one tab's page, with the shell's own parts behind it.
import { WebContentsView, type WebContents } from 'electron'
import { originFromUrl } from '../../../broker/policy/origin.js'
import { askQuestion } from '../question/ask-question.js'
import type { TabRecord } from '../tab-types.js'
import { createAppWindowGate, type GateRequest } from './gate.js'
import { openPageWindow } from './open-page-window.js'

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
      if ('view' in content) serves(content.view, content.url)
      openPageWindow(services, window, content, features, record.tunnelChoice)
    },
    asTab: (view, partition, url) => {
      serves(view, url)
      record.host.adoptPopup(view, partition, true, record.tunnelChoice)
    }
  })
}
