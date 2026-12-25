// What one window knows about the sign-in forms of its tabs: which tab has a password field, which
// credential a tab just submitted and whether it is worth offering to keep, and what the password button
// and the chooser may show. Decisions are in `save-offer.ts`; this holds the state and runs the timers.
// No `electron` import: the watcher's messages, the vault, settings and the overlay slot come in as
// dependencies, so the rules are tested with fakes.
import type { WebContents } from 'electron'
import { originFromSenderFrame } from '../../broker/policy/origin.js'
import type { OverlayAnchor } from '../overlays/overlay-types.js'
import type { SlotAsk } from '../overlays/tab-slots.js'
import type { ShellWindow } from '../shell/window-registry.js'
import type { FieldRect, FormCommand, FormConfig, FormMessage } from './form-message.js'
import type { FormSender } from './form-watch-ipc.js'
import { classify, judge, KEEP_MS, QUIET_MS, SUCCESS_WINDOW_MS } from './save-offer.js'
import type { Navigation, Observed, OfferKind, PendingCredential } from './save-offer.js'
import type { Login, PasswordVault } from './vault.js'

export const SAVE_OVERLAY = 'password-save'
export const FILL_OVERLAY = 'password-fill'
export const SUGGEST_OVERLAY = 'password-suggest'
const MAX_NAVIGATIONS = 8
/** A press on the chooser under a box takes the keyboard from the page, which reports the box blurred within this long. */
export const PRESS_BLUR_MS = 1000
/** A blur no press has explained closes the chooser after this long, so a press that reaches main just after the blur it caused still keeps it. */
export const BLUR_GRACE_MS = 50

export interface FormsDeps {
  readonly vault: PasswordVault
  readonly settings: { get: (key: 'passwords.offerToSave' | 'passwords.autofill') => boolean }
  /** This process is a private session: nothing is offered and nothing is kept. */
  readonly isPrivate: boolean
  /** An app served in a partition of its own runs its own sign-in; the watcher stays out of it. */
  readonly isAppTab: (tabId: string) => boolean
  readonly now: () => number
  readonly schedule: (run: () => void, ms: number) => () => void
  readonly requestSlot: (ask: SlotAsk) => { cancel: () => void }
  readonly anchor: () => OverlayAnchor | undefined
  readonly send: (contents: WebContents, origin: string, command: FormCommand) => boolean
  readonly liveContents: (tabId: string) => WebContents | undefined
  /** Whether the tab is the one in front: only that tab's box may open a chooser. */
  readonly isActive: (tabId: string) => boolean
  /** Shows the chooser under the box the page reported; the tab's own place is the registry's to know. */
  readonly openSuggest: (tabId: string, field: FocusedField) => void
  readonly closeSuggest: () => void
  /** Whether the chooser under a box is up now. */
  readonly isSuggestOpen: () => boolean
}

/** What the chrome draws from: how many logins the page's sign-in form could use, and whether an offer to keep one is waiting. */
export interface LoginState { count: number, offer: boolean, signUp: boolean }
export const NO_LOGINS: LoginState = { count: 0, offer: false, signUp: false }

/** What the save prompt shows of the pending credential: never the password itself. */
export interface OfferView { kind: 'save' | 'update', origin: string, username: string }

const sameRect = (a: FieldRect, b: FieldRect): boolean => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height

/** Where the field the person focused is, in the tab's own pixels, and how wide the page was when it said so. */
export interface FocusedField { rect: FieldRect, viewWidth: number, signUp: boolean }

interface Pending {
  readonly credential: PendingCredential
  kind: Exclude<OfferKind, 'none'> | null
  login: Login | undefined
  ask: { cancel: () => void } | undefined
  classifying: boolean
  readonly timers: Array<() => void>
}

interface TabForms {
  origin: string | null
  hasPassword: boolean
  signUp: boolean
  fields: Observed['fields']
  navigations: Navigation[]
  pending: Pending | null
  /** The chooser was closed with Escape: it does not open by itself again until the page loads anew. */
  chooserDismissed: boolean
  focused: FocusedField | null
}

/** Who reads the keys while the chooser under a box is open: it never has the keyboard, so main offers each key first. */
export interface KeyHandler { readonly tabId: string, handle: (key: string, repeat?: boolean) => boolean }

export interface WindowForms {
  config: (tabId: string, origin: string) => FormConfig
  hello: (sender: FormSender) => void
  fields: (sender: FormSender, message: Extract<FormMessage, { type: 'fields' }>) => void
  focus: (sender: FormSender, message: Extract<FormMessage, { type: 'focus' }>) => void
  /** The box the chooser hung from lost focus. */
  blur: (sender: FormSender) => void
  /** The chooser under a box took the keyboard because the person pressed it: the page's next blur is that press, not the person leaving the box. */
  chooserPressed: () => void
  setKeys: (handler: KeyHandler | null) => void
  /** Whether the chooser under a box took this key of this tab; the key then never reaches the page. */
  keyFor: (tabId: string, key: string, repeat?: boolean) => boolean
  submit: (sender: FormSender, message: Extract<FormMessage, { type: 'submit' }>) => void
  navigated: (tabId: string, navigation: Omit<Navigation, 'at'>) => void
  tabGone: (tabId: string) => void
  /** The settings or the vault changed: every tab's watcher is told what it may do now. */
  configChanged: () => void
  loginState: (tabId: string | null) => LoginState
  logins: (tabId: string) => Login[]
  /** Whether the chooser would open under a focused box of this tab now: the one rule `focus` applies. */
  chooserWanted: (tabId: string) => boolean
  dismissChooser: (tabId: string) => void
  /** The pending offer of a tab, once it is worth showing. */
  offerFor: (tabId: string) => OfferView | undefined
  save: (tabId: string, username: string) => Promise<boolean>
  never: (tabId: string) => void
  /** "Not now": the offer is over. */
  decline: (tabId: string) => void
  reveal: (tabId: string) => string | undefined
  /** The password button: shows the prompt of a waiting offer again. False when there is none. */
  reopenOffer: (tabId: string) => boolean
  onChange: (listener: () => void) => () => void
}

export function createWindowForms (window: ShellWindow, deps: FormsDeps): WindowForms {
  const tabs = new Map<string, TabForms>()
  const listeners = new Set<() => void>()
  const notify = (): void => { for (const listener of [...listeners]) listener() }
  let keys: KeyHandler | null = null
  let pressedAt: number | null = null
  /** The page's blur for that press has been heard: the focus it reports next is the keyboard coming back from the press. */
  let pressHeard = false
  /** The box the chooser under a box was last opened for. */
  let suggestedFor: { tabId: string, rect: FieldRect, box: number } | null = null
  /** The close a blur has put off for `BLUR_GRACE_MS`. */
  let closeLater: (() => void) | null = null
  const cancelClose = (): void => {
    closeLater?.()
    closeLater = null
  }

  const ready = (): boolean => !deps.isPrivate && deps.vault.state() === 'ready'
  const pressing = (): boolean => pressedAt !== null && deps.now() - pressedAt <= PRESS_BLUR_MS

  function tabOf (tabId: string, origin: string | null = null): TabForms {
    let tab = tabs.get(tabId)
    if (tab === undefined) {
      tab = { origin, hasPassword: false, signUp: false, fields: null, navigations: [], pending: null, chooserDismissed: false, focused: null }
      tabs.set(tabId, tab)
    }
    return tab
  }

  function configFor (tabId: string, origin: string): FormConfig {
    const save = deps.settings.get('passwords.offerToSave')
    const autofill = deps.settings.get('passwords.autofill')
    const on = ready() && (save || autofill) && !deps.isAppTab(tabId)
    return { enabled: on, save: on && save && !deps.vault.never.has(origin), autofill: on && autofill }
  }

  function sendConfig (tabId: string, contents: WebContents, origin: string): void {
    deps.send(contents, origin, { type: 'config', ...configFor(tabId, origin) })
  }

  function clearPending (tab: TabForms): void {
    const pending = tab.pending
    if (pending === null) return
    tab.pending = null
    for (const cancel of pending.timers) cancel()
    pending.ask?.cancel()
  }

  function observed (tab: TabForms): Observed {
    return { navigations: tab.navigations, fields: tab.fields }
  }

  /** Asks the slot for the save prompt; the prompt may go away on its own and the credential stays for the button. */
  function present (tabId: string, pending: Pending): void {
    pending.ask?.cancel()
    let ended = false
    const ask = deps.requestSlot({
      window,
      tabId,
      slot: 'address',
      overlay: SAVE_OVERLAY,
      payload: { tabId },
      anchor: deps.anchor,
      // An ask the slot refuses ends before `requestSlot` returns, so it must not be kept as live.
      closed: () => { ended = true; pending.ask = undefined }
    })
    if (!ended) pending.ask = ask
  }

  async function evaluate (tabId: string, pending: Pending): Promise<void> {
    const tab = tabs.get(tabId)
    if (tab === undefined || tab.pending !== pending) return
    // Once shown, only the clock ends an offer; the page has already proved the sign-in worked.
    if (pending.kind !== null) {
      if (deps.now() - pending.credential.at > KEEP_MS) { clearPending(tab); notify() }
      return
    }
    if (pending.classifying) return
    const verdict = judge(pending.credential, observed(tab), deps.now())
    if (verdict === 'wait') return
    if (verdict === 'drop') { clearPending(tab); notify(); return }
    pending.classifying = true
    const { kind, login } = await classify(deps.vault, pending.credential)
    pending.classifying = false
    if (tab.pending !== pending) return
    if (kind === 'none') { clearPending(tab); notify(); return }
    pending.kind = kind
    pending.login = login
    present(tabId, pending)
    notify()
  }

  function track (tabId: string, pending: Pending): void {
    const run = (): void => { void evaluate(tabId, pending).catch((error: unknown) => { console.error('[passwords] checking a login form failed:', error) }) }
    pending.timers.push(
      deps.schedule(run, QUIET_MS),
      deps.schedule(run, SUCCESS_WINDOW_MS + 1),
      deps.schedule(run, KEEP_MS + 1)
    )
  }

  /** A chooser opens under a focused sign-in box when the site has logins to offer, or the form is a sign-up, and the person has not said no to it on this page. */
  function wantsSuggest (tabId: string, tab: TabForms): boolean {
    if (!ready() || tab.origin === null || tab.chooserDismissed) return false
    if (!deps.settings.get('passwords.autofill') || deps.isAppTab(tabId) || !deps.isActive(tabId)) return false
    return tab.signUp || deps.vault.list(tab.origin).length > 0
  }

  function broadcast (): void {
    for (const [tabId, tab] of tabs) {
      const contents = deps.liveContents(tabId)
      const origin = contents === undefined ? null : originFromSenderFrame(contents.mainFrame)
      if (contents !== undefined && origin !== null) sendConfig(tabId, contents, origin)
      // With the feature off nothing is kept waiting.
      if (!ready() || !deps.settings.get('passwords.offerToSave')) clearPending(tab)
    }
    notify()
  }

  const pendingOf = (tabId: string): Pending | undefined => {
    const pending = tabs.get(tabId)?.pending
    return pending === null || pending === undefined || pending.kind === null ? undefined : pending
  }

  return {
    config: configFor,

    hello (sender) {
      const tab = tabOf(sender.tabId, sender.origin)
      // A new document: what the last one said about its fields is gone.
      tab.origin = sender.origin
      tab.hasPassword = false
      tab.signUp = false
      tab.fields = null
      sendConfig(sender.tabId, sender.contents, sender.origin)
      notify()
    },

    fields (sender, message) {
      const tab = tabOf(sender.tabId, sender.origin)
      tab.origin = sender.origin
      tab.hasPassword = message.hasPassword
      tab.signUp = message.signUp
      tab.fields = { hasPassword: message.hasPassword, at: deps.now() }
      const pending = tab.pending
      if (pending !== null) void evaluate(sender.tabId, pending).catch((error: unknown) => { console.error('[passwords] checking a login form failed:', error) })
      notify()
    },

    focus (sender, message) {
      const tab = tabOf(sender.tabId, sender.origin)
      tab.focused = { rect: message.rect, viewWidth: message.viewWidth, signUp: message.signUp }
      tab.signUp = message.signUp
      tab.hasPassword = true
      const closing = closeLater !== null
      cancelClose()
      // A press on the chooser hands the keyboard to it and back: the page reports the same box focused again, and the
      // chooser already under that box stays as it is, even when the box has grown or moved since the chooser was placed.
      const rect = message.rect
      const shownFor = suggestedFor !== null && suggestedFor.tabId === sender.tabId && suggestedFor.box === message.box && deps.isSuggestOpen() ? suggestedFor : null
      const keyboardBack = pressHeard && pressing()
      pressedAt = null
      pressHeard = false
      const open = shownFor !== null && (keyboardBack || sameRect(shownFor.rect, rect))
      if (open && keyboardBack) {
        suggestedFor = { tabId: sender.tabId, rect, box: message.box }
        console.info('[passwords] the keyboard came back to the box after a press on the sign-in list, which stays open')
      }
      // A blur's close that this focus does not undo is no longer put off.
      if (!open && closing) deps.closeSuggest()
      if (!open && wantsSuggest(sender.tabId, tab)) {
        suggestedFor = { tabId: sender.tabId, rect, box: message.box }
        deps.openSuggest(sender.tabId, tab.focused)
      }
      notify()
    },

    blur () {
      // The first blur after a press is the press itself: the person has not left the box.
      if (pressing() && !pressHeard) {
        pressHeard = true
        return
      }
      pressedAt = null
      pressHeard = false
      // The press may reach main just after the blur it caused: the close waits for it.
      cancelClose()
      closeLater = deps.schedule(() => {
        closeLater = null
        if (deps.isSuggestOpen()) console.info('[passwords] the sign-in list closed because its box lost the keyboard')
        deps.closeSuggest()
      }, BLUR_GRACE_MS)
    },

    chooserPressed () {
      console.info('[passwords] a press on the sign-in list took the keyboard from its box')
      pressedAt = deps.now()
      // A blur that came first is this press's: the close it put off is off.
      pressHeard = closeLater !== null
      cancelClose()
    },

    setKeys: (handler) => { keys = handler },

    keyFor: (tabId, key, repeat) => keys !== null && keys.tabId === tabId && keys.handle(key, repeat),

    submit (sender, message) {
      const config = configFor(sender.tabId, sender.origin)
      if (!config.save) return
      const tab = tabOf(sender.tabId, sender.origin)
      clearPending(tab)
      const pending: Pending = {
        credential: { origin: sender.origin, username: message.username, password: message.password, at: deps.now() },
        kind: null, login: undefined, ask: undefined, classifying: false, timers: []
      }
      tab.pending = pending
      track(sender.tabId, pending)
      void evaluate(sender.tabId, pending).catch((error: unknown) => { console.error('[passwords] checking a login form failed:', error) })
    },

    navigated (tabId, navigation) {
      const tab = tabOf(tabId)
      tab.navigations.push({ ...navigation, at: deps.now() })
      if (tab.navigations.length > MAX_NAVIGATIONS) tab.navigations.shift()
      if (!navigation.inPage) {
        tab.origin = navigation.origin
        tab.hasPassword = false
        tab.signUp = false
        tab.fields = null
        tab.focused = null
        tab.chooserDismissed = false
      }
      const pending = tab.pending
      if (pending !== null) {
        // A shown offer goes when the tab leaves the site it was made for.
        if (pending.kind !== null && navigation.origin !== pending.credential.origin) clearPending(tab)
        else void evaluate(tabId, pending).catch((error: unknown) => { console.error('[passwords] checking a login form failed:', error) })
      }
      notify()
    },

    tabGone (tabId) {
      const tab = tabs.get(tabId)
      if (tab === undefined) return
      clearPending(tab)
      tabs.delete(tabId)
      notify()
    },

    configChanged: broadcast,

    loginState (tabId) {
      const tab = tabId === null ? undefined : tabs.get(tabId)
      if (tabId === null || tab === undefined || !ready()) return NO_LOGINS
      const offer = tab.pending?.kind != null && deps.settings.get('passwords.offerToSave')
      const fill = tab.hasPassword && tab.origin !== null && deps.settings.get('passwords.autofill') && !deps.isAppTab(tabId)
      return {
        count: fill ? deps.vault.list(tab.origin as string).length : 0,
        offer,
        signUp: fill && tab.signUp
      }
    },

    logins (tabId) {
      const origin = tabs.get(tabId)?.origin
      if (origin === null || origin === undefined || !ready()) return []
      return [...deps.vault.list(origin)].sort((a, b) => b.used - a.used || b.created - a.created)
    },

    chooserWanted: (tabId) => {
      const tab = tabs.get(tabId)
      return tab !== undefined && wantsSuggest(tabId, tab)
    },

    dismissChooser (tabId) {
      const tab = tabs.get(tabId)
      if (tab !== undefined) tab.chooserDismissed = true
    },

    offerFor (tabId) {
      const pending = pendingOf(tabId)
      if (pending === undefined || pending.kind === null) return undefined
      return { kind: pending.kind, origin: pending.credential.origin, username: pending.login?.username ?? pending.credential.username }
    },

    async save (tabId, username) {
      const pending = pendingOf(tabId)
      if (pending === undefined || !ready()) return false
      const name = pending.kind === 'update' ? pending.login?.username ?? pending.credential.username : username
      const saved = await deps.vault.save({ origin: pending.credential.origin, username: name, password: pending.credential.password })
      if (saved === null) return false
      const tab = tabs.get(tabId)
      if (tab?.pending === pending) {
        tab.pending = null
        for (const cancel of pending.timers) cancel()
      }
      notify()
      return true
    },

    never (tabId) {
      const pending = pendingOf(tabId)
      if (pending === undefined) return
      deps.vault.never.add(pending.credential.origin)
      const tab = tabs.get(tabId)
      if (tab !== undefined) clearPending(tab)
      broadcast()
    },

    decline (tabId) {
      const tab = tabs.get(tabId)
      if (tab === undefined) return
      clearPending(tab)
      notify()
    },

    reveal: (tabId) => pendingOf(tabId)?.credential.password,

    reopenOffer (tabId) {
      const pending = pendingOf(tabId)
      if (pending === undefined) return false
      if (pending.ask === undefined) present(tabId, pending)
      return true
    },

    onChange (listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }
  }
}
