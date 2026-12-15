// Cancels, in every session a website runs in, the subresource requests a Web3 Score provider's block list names, and counts
// them for the site info. The lists and what they match are ../browsing/score-filter-lists.ts's and
// ../browsing/score-filter-enforcer.ts's. Registered through the web-request owner, never a raw `session.webRequest`, which would
// replace a sibling's listener, and only while some list is in use, so a browser whose providers publish none pays nothing per
// request.
import type { WebContents } from 'electron'
import { blockedByLists, scoreFilterBlocks } from '../browsing/score-filter-enforcer.js'
import { FILTER_OFF_SETTING } from '../browsing/score-filter-switch.js'
import { createCancelLog } from '../diagnostics/cancel-log.js'
import type { ShellInstaller } from '../shell/shell-installers.js'
import { scoreFilterStartDelayMs } from '../verifier/test-seam.js'
import { handlerWhileNeeded } from './handler-while-needed.js'
import { webRequestOwnerFor } from './web-request-owner.js'
import { forEachWebsiteSession } from './website-sessions.js'

/** After the extensions' own handlers (declarativeNetRequest 1000, webRequest 1100): what an extension already cancelled is theirs, and only what is left is counted as a block list's. */
export const SCORE_FILTER_ORDER = 1200
const WEB = ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*']
const WEB_ADDRESS = (url: string): boolean => /^(?:https?|wss?):\/\//.test(url)

export const installScoreFilterGate: ShellInstaller = {
  name: 'score-filter-gate',
  install: (_app, services, ctx) => {
    const lists = services.scoreFilters
    const cancelled = createCancelLog('[score-filter-gate] a request could not be judged against the block lists, so it was cancelled')
    // The shared session and each session of its own a website gets: a list holds wherever the site runs.
    forEachWebsiteSession((target) => {
      const owner = webRequestOwnerFor(target)
      const gate = handlerWhileNeeded(() => lists.inUse(), () => owner.onBeforeRequest(SCORE_FILTER_ORDER, { urls: WEB }, WEB_ADDRESS, (details, current) => {
        try {
          const page = details.webContents
          const request = { url: details.url, resourceType: details.resourceType, initiatorOrigin: details.initiatorOrigin, fromPage: page !== undefined }
          if (!blockedByLists(request, lists.matcher())) return current
          if (page !== undefined) scoreFilterBlocks.add(page)
          return { ...current, cancel: true }
        } catch (error) {
          // The composer takes a failing handler for "no opinion", which is a pass: a block list that cannot be read cancels.
          cancelled(error)
          return { ...current, cancel: true }
        }
      }))
      gate.sync()
      lists.onChange(gate.sync)
    })

    // A page's count is of the document it shows: a new one starts again.
    const watched = new WeakSet<WebContents>()
    const watch = (contents: WebContents): void => {
      if (watched.has(contents)) return
      watched.add(contents)
      contents.on('did-navigate', () => { scoreFilterBlocks.reset(contents) })
    }
    services.tabLifecycle.subscribe({
      tabCreated: watch,
      viewReplaced: (_old, contents) => { watch(contents) }
    })

    // The providers that are on, and each one's switch, decide whose list is used.
    ctx.integrations?.onChange(() => { lists.changed() })
    services.settings.onChange(({ key }) => { if (key === FILTER_OFF_SETTING) lists.changed() })
    const delay = scoreFilterStartDelayMs()
    if (delay !== undefined) setTimeout(() => { lists.start() }, delay).unref()
  }
}
