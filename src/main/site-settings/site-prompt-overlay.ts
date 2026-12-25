// The one overlay behind the three surfaces a site's permissions have: the
// question under the address bar ("ask"), the offer to start Orivon again that
// follows a grant which turned the graphics mode on ("restart"), and the bubble
// under the chip that lists what this page was asked and lets the person change
// it ("review"). The page sends a few fixed words; the site, the kinds and the
// tab are always read here, in main, never taken from the page.
import { originFromUrl } from '../../broker/policy/origin.js'
import { createKeyQuiet } from '../overlays/key-quiet.js'
import type { OverlayDef, OverlayHandler, OverlayWindow } from '../overlays/overlay-types.js'
import { slotClosed } from '../overlays/tab-slots.js'
import { commandById } from '../shortcuts/commands.js'
import { pendingAsk, pendingRestart, SITE_PROMPT_OVERLAY } from './ask-site.js'
import { kindRemembers, siteKindById, type SiteKind, type SiteValue } from './kinds.js'
import { pageAccess, type PageAccess } from './page-access.js'
import { askView, restartView, reviewView, type AskView, type RestartView, type ReviewRow, type ReviewView } from './site-prompt-text.js'

const PROMPT_WIDTH = 360

/** An answer is ignored this long after the question appears, so a click or key meant for the page cannot land on it. Enforced here: the page only draws the buttons as not ready. */
export const ANSWER_GUARD_MS = 500

type Current = { mode: 'none' } | { mode: 'ask', id: string } | { mode: 'restart', id: string } | { mode: 'review', tabId: string }

type Command =
  | { type: 'answer', id: string, answer: 'allow' | 'block' }
  | { type: 'drawn', id: string }
  | { type: 'restart', id: string }
  | { type: 'set', kind: SiteKind, value: SiteValue }
  | { type: 'reload' }
  | { type: 'settings' }

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/** Only the fixed shapes, with no extra keys: anything else is not a command of this overlay. */
function asCommand (command: unknown): Command | undefined {
  if (!isRecord(command)) return undefined
  const { type, ...rest } = command
  const keys = Object.keys(rest).sort().join(',')
  if ((type === 'reload' || type === 'settings') && keys === '') return { type }
  if ((type === 'drawn' || type === 'restart') && keys === 'id') return typeof rest['id'] === 'string' ? { type, id: rest['id'] } : undefined
  if (type === 'answer' && keys === 'answer,id') {
    const { id, answer } = rest
    return typeof id === 'string' && (answer === 'allow' || answer === 'block') ? { type, id, answer } : undefined
  }
  if (type === 'set' && keys === 'kind,value') {
    const kind = siteKindById(rest['kind'])
    const { value } = rest
    return kind !== undefined && (value === 'ask' || value === 'allow' || value === 'block') ? { type, kind: kind.id, value } : undefined
  }
  return undefined
}

/** The payload of a show: an ask the asker is holding, the offer to start again that follows one, or the review of the tab in front. */
function asShown (payload: unknown): { mode: 'ask' | 'restart', id: string } | { mode: 'review' } | undefined {
  if (!isRecord(payload)) return undefined
  if (payload['mode'] === 'review' && Object.keys(payload).length === 1) return { mode: 'review' }
  const { mode, id } = payload
  return (mode === 'ask' || mode === 'restart') && typeof id === 'string' ? { mode, id } : undefined
}

export function createSitePrompt ({ window, services, close, send }: OverlayWindow, access: PageAccess<Electron.WebContents> = pageAccess, now: () => number = Date.now): OverlayHandler {
  let current: Current = { mode: 'none' }
  // The guard counts from the page drawing the question, never from the show: the page loads cold, so the show can come long before anything is on screen.
  let shownAt: number | null = null
  // A key typed at the page when the prompt appears must not reach Allow either: the keyboard has to be quiet for the guard's length too.
  const keys = createKeyQuiet(now)
  let stopWatching: (() => void) | undefined

  /** A new document ends the review; a page that only rewrites its own address does not. */
  function closeOnNewDocument (wc: Electron.WebContents): void {
    const onNavigate = (): void => { close() }
    wc.once('did-navigate', onNavigate)
    stopWatching = () => { wc.removeListener('did-navigate', onNavigate) }
  }

  /** The tab the bubble is about, while it is still the one in front and on the page the record describes. */
  function reviewTab (tabId: string): { wc: Electron.WebContents, origin: string } | undefined {
    if (window.tabs.getState().activeTabId !== tabId) return undefined
    const wc = window.tabs.liveWebContents(tabId)
    if (wc === undefined) return undefined
    const origin = access.originOf(wc)
    return origin !== null && originFromUrl(wc.getURL()) === origin ? { wc, origin } : undefined
  }

  function rowsOf (wc: Electron.WebContents, origin: string): ReviewRow[] {
    return access.entries(wc).flatMap(({ kind }): ReviewRow[] => {
      const def = siteKindById(kind)
      if (def === undefined) return []
      const stored = services.siteSettings.get(origin, kind)
      const defaultBlocks = services.settings.get(def.settingKey) === 'block'
      const value: SiteValue = stored ?? (defaultBlocks ? 'block' : 'ask')
      return [{ kind, label: def.label, value, askOffered: !defaultBlocks, allowOffered: kindRemembers(def, 'allow') }]
    })
  }

  /** Whether a press counts: one that comes inside the guard starts it over, so a run of clicks never ends in an answer. */
  function ready (): boolean {
    if (shownAt === null) return false
    if (now() - shownAt >= ANSWER_GUARD_MS) return keys.quietFor() >= ANSWER_GUARD_MS
    shownAt = now()
    send({ type: 'arm' })
    return false
  }

  return {
    key: keys.onKey,
    show: (payload): AskView | RestartView | ReviewView | undefined => {
      current = { mode: 'none' }
      stopWatching?.()
      stopWatching = undefined
      shownAt = null
      keys.reset()
      const shown = asShown(payload)
      if (shown?.mode === 'ask') {
        const ask = pendingAsk(shown.id)
        if (ask === undefined || ask.window !== window) return undefined
        current = { mode: 'ask', id: ask.id }
        return askView(ask.id, ask.origin, ask.kinds, ask.sysex, ask.restart, services.isPrivate, ANSWER_GUARD_MS)
      }
      if (shown?.mode === 'restart') {
        const offer = pendingRestart(shown.id)
        if (offer === undefined || offer.window !== window) return undefined
        current = { mode: 'restart', id: offer.id }
        return restartView(offer.id, offer.reopens, ANSWER_GUARD_MS)
      }
      if (shown?.mode === 'review') {
        const tabId = window.tabs.getState().activeTabId
        const tab = tabId === null ? undefined : reviewTab(tabId)
        if (tabId === null || tab === undefined) return undefined
        const rows = rowsOf(tab.wc, tab.origin)
        if (rows.length === 0) return undefined
        current = { mode: 'review', tabId }
        closeOnNewDocument(tab.wc)
        return reviewView(tab.origin, rows, commandById('siteSettings.open')?.pending !== true)
      }
      return undefined
    },

    request: (command) => {
      const asked = asCommand(command)
      if (asked === undefined) return undefined
      if (asked.type === 'drawn') {
        if ((current.mode === 'ask' || current.mode === 'restart') && current.id === asked.id && shownAt === null) shownAt = now()
        return true
      }
      if (asked.type === 'restart') {
        if (current.mode !== 'restart' || current.id !== asked.id) return undefined
        const offer = pendingRestart(asked.id)
        if (offer === undefined || !ready()) return undefined
        // Closed first, so the offer is gone by the time the browser starts to end.
        close()
        offer.run()
        return undefined
      }
      if (asked.type === 'answer') {
        if (current.mode !== 'ask' || current.id !== asked.id) return undefined
        const ask = pendingAsk(asked.id)
        if (ask === undefined || !ready()) return undefined
        // The answer first, then the close: closing alone would settle the ask as "not now".
        ask.settle(asked.answer)
        close()
        return undefined
      }
      if (current.mode !== 'review') return undefined
      const tab = reviewTab(current.tabId)
      if (tab === undefined) { close(); return undefined }
      if (asked.type === 'reload') {
        close()
        tab.wc.reload()
      } else if (asked.type === 'settings') {
        if (commandById('siteSettings.open')?.pending === true) return undefined
        close()
        services.commands.run('siteSettings.open', window)
      } else {
        // Only what this page was asked about, on the site it is on now.
        if (!access.entries(tab.wc).some((entry) => entry.kind === asked.kind)) return undefined
        const def = siteKindById(asked.kind)
        if (def === undefined || (asked.value !== 'ask' && !kindRemembers(def, asked.value))) return undefined
        if (asked.value === 'ask') services.siteSettings.forget(tab.origin, asked.kind)
        else {
          services.siteSettings.set(tab.origin, asked.kind, asked.value)
          access.note(tab.wc, tab.origin, asked.kind, asked.value === 'allow' ? 'allowed' : 'blocked')
        }
        return { kind: asked.kind, value: asked.value }
      }
      return undefined
    },

    // The site-access chip toggles this overlay to review a page's permissions: a click on it while a question or a
    // restart offer is up must not end it, as "not now" or as Later.
    holdsOnToggle: () => current.mode === 'ask' || current.mode === 'restart',

    // A resize moves the question under the person's pointer, and a window that comes back may be under it: the guard starts over.
    moved: () => {
      if ((current.mode !== 'ask' && current.mode !== 'restart') || shownAt === null) return
      shownAt = now()
      send({ type: 'arm' })
    },

    closed: (reason) => {
      const was = current
      current = { mode: 'none' }
      stopWatching?.()
      stopWatching = undefined
      // The slot decides what the close means: a tab switch only hides the question, anything else ends it as "not now".
      if (was.mode === 'ask' || was.mode === 'restart') slotClosed(window, SITE_PROMPT_OVERLAY, reason)
    }
  }
}

export const sitePromptOverlay: OverlayDef = {
  name: SITE_PROMPT_OVERLAY,
  placement: { kind: 'anchor', width: PROMPT_WIDTH, align: 'left' },
  surface: 'panel',
  // Focus goes to the prompt so a key the person types at the page cannot answer it; the page puts it on the dialog, not a button.
  focus: 'take',
  layer: 'bar',
  question: true,
  // A click elsewhere leaves a question open and a tab switch hides it. A new document ends a question in ask-site.ts, an offer
  // to restart there when the tab leaves the site, and a review in the handler; the slot's own navigation close also fires when a
  // page only rewrites its address, which must not dismiss a question a single-page app is waiting on. The review bubble closes itself on blur.
  closeOn: { blur: false, tabSwitch: true, navigation: false, layout: false },
  keep: 'fresh',
  height: { initial: 170, min: 100, max: 460 },
  attach: (win) => createSitePrompt(win)
}
