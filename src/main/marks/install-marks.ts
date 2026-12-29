// Wires the `<orivon-mark>` elements of every tab: the watcher's channel, the lookups its subjects cause, the grant and provider
// changes that draw them again, and the card a person's press opens. Registered in `../shell/shell-installers.ts`.
import { ipcMain } from 'electron'
import type { WebContents } from 'electron'
import { originFromSenderFrame } from '../../broker/policy/origin.js'
import { WEB3_SCORE_CODE } from '../../integrations/dependency-graph.js'
import { neutralMark } from '../browsing/page-mark.js'
import type { PageMark } from '../browsing/page-mark.js'
import { sitePopups } from '../site-settings/site-popups.js'
import { wayOfPage } from '../sessions/page-way.js'
import { crossingAnchor } from '../shell/actions/prompt-anchor.js'
import type { ShellInstaller } from '../shell/shell-installers.js'
import { cardOf } from './mark-display.js'
import { MARK_CARD_OVERLAY } from './mark-card-overlay.js'
import { createMarkDocuments, holdsScoreGrant } from './mark-documents.js'
import type { PressedMark } from './mark-documents.js'
import { installMarkWatchIpc, sendToFrame } from './mark-ipc.js'
import type { MarkSender } from './mark-ipc.js'
import { pressHandler } from './mark-press.js'
import { markPulse } from './mark-pulse.js'

export const installMarks: ShellInstaller = {
  name: 'marks',
  install: (_app, services, ctx) => {
    const docs = createMarkDocuments({
      granted: (origin) => holdsScoreGrant(ctx.broker, origin),
      // The same read of the person's switch that refuses `trust.mark`: an element a page placed is neutral while Web3 Score is off, for a page that holds the grant too.
      standardOff: () => ctx.broker?.use.standardOff(WEB3_SCORE_CODE) ?? false,
      markFor: async (origin, subject, way): Promise<PageMark> => ctx.pageMark === undefined ? neutralMark('not-judged') : await ctx.pageMark(origin, subject, way)
    })
    const watched = new WeakSet<WebContents>()

    /** The card for a press: only while the tab is in front and its page has not moved on. */
    async function openCard (sender: MarkSender, pressed: PressedMark): Promise<void> {
      const { window, contents } = sender
      const unprotected = await window.servedUnprotected?.(contents.mainFrame.url, contents.id).catch(() => false) ?? false
      if (contents.isDestroyed() || originFromSenderFrame(contents.mainFrame) !== sender.origin || window.tabs.getState().activeTabId !== sender.tabId) return
      window.overlays.show(MARK_CARD_OVERLAY, crossingAnchor(window), cardOf(pressed.subject, pressed.origin, pressed.granted, pressed.outcome, unprotected))
    }

    installMarkWatchIpc(ipcMain, services.windows, {
      hello: (sender) => {
        const { contents, origin } = sender
        const doc = docs.open(contents, { origin, way: () => wayOfPage(contents, origin), send: (message) => sendToFrame(contents, origin, message), current: () => !contents.isDestroyed() && originFromSenderFrame(contents.mainFrame) === origin })
        if (!watched.has(contents)) {
          watched.add(contents)
          contents.once('destroyed', () => { docs.close(contents) })
        }
        sendToFrame(contents, origin, { type: 'config', doc })
      },
      subjects: (sender, doc, items) => { docs.subjects(sender.contents, doc, items) },
      press: pressHandler({
        inFront: ({ window, tabId }) => window.tabs.getState().activeTabId === tabId,
        personInput: ({ contents }) => sitePopups.personInput(contents),
        spendInput: ({ contents }) => { sitePopups.spendInput(contents) },
        pressed: ({ contents }, doc, slot) => docs.pressed(contents, doc, slot),
        open: (sender, pressed) => { void openCard(sender, pressed).catch((error: unknown) => { console.error('[marks] the card could not be opened:', error) }) },
        log: (line) => { console.log(line) }
      })
    })

    markPulse.bind({ has: (contents) => docs.marked(contents), pulse: (contents) => docs.pulse(contents) })

    // A grant given or taken, a provider turned on or off, or a provider's marks changed: every drawn element is resolved again.
    ctx.broker?.onGrantsChanged((origin, scope) => { if (scope !== 'code') docs.refresh(origin) }, 'marks')
    services.scoreMarks.onChange(() => { docs.refresh() })
    ctx.integrations?.onChange(() => { docs.refresh() })
    services.settings.onChange(({ key }) => { if (key.startsWith('web3.')) docs.refresh() })
  }
}
