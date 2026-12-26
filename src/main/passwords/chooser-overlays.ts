// The chooser: the accounts saved for the page's site, and for a sign-up form a strong password to use. It is
// Orivon's own HTML and lists usernames and the name of the vault Account that holds each, never a password. A
// login is named by the Account and the id the chooser itself listed, and only such a pair is ever filled; the
// password is read in main from that Account for the active tab's origin and sent to the page's box only while
// the page is still at that origin (`fill-login.ts`). Two defs share one handler: the popup under the
// password button, which takes the keyboard, and the one under a focused box, which never does.
import { originFromSenderFrame, originFromUrl } from '../../broker/policy/origin.js'
import { CLOSE_LIKE_POPUP } from '../overlays/overlay-types.js'
import type { OverlayDef, OverlayHandler, OverlayWindow } from '../overlays/overlay-types.js'
import { fillGenerated, fillLogin } from './fill-login.js'
import { formsFor } from './forms-registry.js'
import { generatePassword } from './generate-password.js'
import type { SiteLogin } from './password-code.js'
import { suggestKey } from './suggest-keys.js'
import { FILL_OVERLAY, SUGGEST_OVERLAY } from './window-forms.js'

/** One row of the chooser: the Account and id to name the login by, the username to show and the name of the Account. Never a password. */
export interface ChooserRow { accountId: string, account: string, id: string, username: string }
export interface ChooserView { logins: ChooserRow[], generated: string | null, mode: 'button' | 'field' }

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/** A click on the popup under a box this soon after it appeared is not a choice: a page can open it under the cursor. */
export const EARLY_CLICK_MS = 500

type Choice = { kind: 'login', accountId: string, id: string } | { kind: 'generate' }

function chooserHandler (win: OverlayWindow, mode: ChooserView['mode']): OverlayHandler {
  const { window, services, close, send } = win
  const forms = formsFor(window, services)
  let tabId: string | null = null
  let generated: string | null = null
  let choices: Choice[] = []
  let selected = -1
  let shownAt = 0
  let showing = 0
  const activeTab = (): string | null => window.tabs.getState().activeTabId

  /** The logins every vault Account holds for the page in front. A private window and a store that cannot keep logins ask no vault at all. */
  async function loginsFor (tab: string): Promise<readonly SiteLogin[]> {
    if (services.isPrivate || services.passwords.state() !== 'ready') return []
    const contents = window.tabs.liveWebContents(tab)
    const origin = contents === undefined ? null : originFromSenderFrame(contents.mainFrame)
    return origin === null ? [] : await services.passwordCode.listForSite(origin)
  }

  /** The one place a choice becomes a fill: null when it was sent, else why the page, the tab or the store no longer allows it. */
  async function choose (choice: Choice): Promise<string | null> {
    if (tabId === null || activeTab() !== tabId) return 'the tab is no longer in front'
    // A store that cannot keep logins, or a private window, gives nothing to a page.
    if (services.isPrivate || services.passwords.state() !== 'ready') return 'the store cannot keep logins'
    const contents = window.tabs.liveWebContents(tabId)
    if (contents === undefined) return 'the tab is gone'
    if (choice.kind === 'login') return await fillLogin(contents, services.passwordCode, choice.accountId, choice.id) ? null : 'the page is not at the login\'s site any more, or the vault gave no password for it'
    if (generated === null) return 'the list holds no strong password'
    const origin = originFromUrl(contents.mainFrame.url)
    if (origin === null) return 'the page is not at a web address'
    return fillGenerated(contents, origin, generated) ? null : 'the page moved before the strong password was sent'
  }

  async function pick (choice: Choice): Promise<boolean> {
    const tab = tabId
    const refused = await choose(choice)
    if (refused !== null) {
      console.warn(`[passwords] a choice in the sign-in list filled nothing: ${refused}`)
      return false
    }
    // The person has answered: the boxes they tab to next on this page are theirs to fill.
    if (tab !== null) forms.dismissChooser(tab)
    close()
    return true
  }

  const keys = (key: string): boolean => {
    const step = suggestKey(choices.length, selected, key)
    if (step.action === 'pass') return false
    if (step.action === 'dismiss') {
      if (tabId !== null) forms.dismissChooser(tabId)
      close()
      return true
    }
    if (step.action === 'move') {
      selected = step.selected
      send({ type: 'select', index: selected })
      return true
    }
    const choice = choices[selected]
    if (choice !== undefined) void pick(choice).catch((error: unknown) => { console.error('[passwords] picking a saved login failed:', error) })
    return true
  }

  return {
    show: async () => {
      const id = activeTab()
      if (id === null) { close(); return undefined }
      const turn = ++showing
      const state = forms.loginState(id)
      const logins = await loginsFor(id)
      // The overlay may have closed, or the person gone to another tab, while the vaults answered.
      if (turn !== showing) return undefined
      if (activeTab() !== id) { close(); return undefined }
      generated = state.signUp ? generatePassword() : null
      if (logins.length === 0 && generated === null) { close(); return undefined }
      tabId = id
      selected = -1
      shownAt = Date.now()
      choices = [...(generated === null ? [] : [{ kind: 'generate' } as const]), ...logins.map((login): Choice => ({ kind: 'login', accountId: login.accountId, id: login.id }))]
      if (mode === 'field') forms.setKeys({ tabId: id, handle: keys })
      const view: ChooserView = { logins: logins.map(({ accountId, account, id: loginId, username }) => ({ accountId, account, id: loginId, username })), generated, mode }
      return view
    },
    request: async (command) => {
      if (!isRecord(command) || tabId === null) return undefined
      if (mode === 'field' && Date.now() - shownAt < EARLY_CLICK_MS && (command['type'] === 'fill' || command['type'] === 'generate')) {
        console.warn(`[passwords] a press on the sign-in list came ${String(Date.now() - shownAt)} ms after it appeared and was not taken for a choice`)
        return { ok: false }
      }
      switch (command['type']) {
        case 'fill': {
          const { accountId, id } = command
          if (typeof accountId !== 'string' || typeof id !== 'string') return undefined
          // Only a login this chooser listed is filled: the page of the overlay can send any pair.
          const listed = choices.find((choice) => choice.kind === 'login' && choice.accountId === accountId && choice.id === id)
          return { ok: listed !== undefined && await pick(listed) }
        }
        case 'generate':
          return { ok: await pick({ kind: 'generate' }) }
        case 'manage':
          close()
          services.commands.run('passwords.open', window)
          return undefined
        case 'hover': {
          // Under a box, Enter is read here: the row the pointer highlighted is the one it fills.
          const index = command['index']
          if (mode === 'field' && typeof index === 'number' && Number.isInteger(index) && index >= 0 && index < choices.length) selected = index
          return undefined
        }
        default:
          return undefined
      }
    },
    // A press on the chooser under a box gives it the keyboard for an instant; the host hands it straight back.
    focused: () => { if (mode === 'field') forms.chooserPressed() },
    closed: (reason) => {
      showing += 1
      if (mode === 'field') forms.setKeys(null)
      // Escape is the person saying no: the chooser does not reopen by itself for this page.
      if (reason === 'escape' && tabId !== null) forms.dismissChooser(tabId)
      tabId = null
      generated = null
      choices = []
    }
  }
}

/** The popup under the password button. */
export const passwordFillOverlay: OverlayDef = {
  name: FILL_OVERLAY,
  placement: { kind: 'anchor', width: 320, align: 'right' },
  surface: 'menu',
  focus: 'take',
  layer: 'popup',
  closeOn: CLOSE_LIKE_POPUP,
  keep: 'fresh',
  height: { initial: 120, min: 80, max: 360 },
  attach: (win) => chooserHandler(win, 'button')
}

/** The popup under a focused sign-in box: the page keeps the keyboard, and main passes the arrow keys, Enter and Escape to it. */
export const passwordSuggestOverlay: OverlayDef = {
  name: SUGGEST_OVERLAY,
  placement: { kind: 'anchor', width: 320, align: 'left' },
  surface: 'menu',
  focus: 'never',
  layer: 'popup',
  closeOn: { blur: false, tabSwitch: true, navigation: true, layout: true },
  keep: 'fresh',
  height: { initial: 120, min: 80, max: 360 },
  attach: (win) => chooserHandler(win, 'field')
}
