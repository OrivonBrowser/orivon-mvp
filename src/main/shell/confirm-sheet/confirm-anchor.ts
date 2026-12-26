// A confirmation whose asking tab is gone or never existed: a background payment leg, a refund at the next launch, an
// integration's nested call that has no site at its root. It is asked on the wallet's page, brought to the front where it
// is open and opened on its activity place where it is not, in the window the person last used, and nowhere else. Only a signature that is due opens a tab: a site's
// own call asks on the site's tab, and answers `cancelled` when that tab is gone. Nothing is ever signed without an
// answered sheet, and a private session has no wallet page to anchor on.
import type { ShellWindow, WindowRegistry } from '../window-registry.js'
import type { ConfirmOptions, Confirmation } from './ask-confirmation.js'
import type { ConfirmAnswer, ConfirmSpec } from './confirm-spec.js'

/** The page whose tab holds the sheet. */
export const ANCHOR_URL = 'orivon://wallet/activity'

/** `unavailable` is a private session's answer: the person has no wallet page there. */
export type AnchoredAnswer = ConfirmAnswer | 'unavailable'

/** What a caller holds while an anchored confirmation lives: a `Confirmation` whose answer can also be `unavailable`. */
export interface AnchoredConfirmation extends Omit<Confirmation, 'answer'> {
  readonly answer: Promise<AnchoredAnswer>
}

/** Who the confirmation is for. An integration may wait with one at a time; the browser's own work keeps the tab slots' queue. */
export type AnchorCaller = { readonly kind: 'internal' } | { readonly kind: 'integration', readonly principal: string }

export interface AnchorDeps {
  readonly windows: Pick<WindowRegistry, 'lastFocused'>
  readonly isPrivate: () => boolean
  /** Opens or brings to the front the anchor page in `window` and resolves with its tab once it has loaded, or undefined when it cannot. */
  readonly open: (window: ShellWindow) => Promise<string | undefined>
  readonly ask: (window: ShellWindow, tabId: string, spec: ConfirmSpec, options?: ConfirmOptions) => Confirmation
}

export type AskAnchored = (spec: ConfirmSpec, caller: AnchorCaller, options?: ConfirmOptions) => AnchoredConfirmation

const refusedAnchored = (answer: AnchoredAnswer): AnchoredConfirmation => ({ answer: Promise.resolve(answer), failed: async () => {}, finish: () => {} })

export function createAskAnchored (deps: AnchorDeps): AskAnchored {
  /** The integration principals with a confirmation waiting or shown, until the confirmation ends. */
  const waiting = new Set<string>()
  return (spec, caller, options) => {
    if (deps.isPrivate()) return refusedAnchored('unavailable')
    if (caller.kind === 'integration') {
      // Without a limit per integration, one could fill the anchor tab's queue and push payment legs out of it.
      if (waiting.has(caller.principal)) return refusedAnchored('cancelled')
      waiting.add(caller.principal)
    }
    const release = (): void => { if (caller.kind === 'integration') waiting.delete(caller.principal) }
    const opened = (async (): Promise<Confirmation | undefined> => {
      const window = deps.windows.lastFocused()
      if (window === undefined || window.window.isDestroyed()) return undefined
      const tabId = await deps.open(window)
      // The anchor tab closing ends the sheet as cancelled, like any tab.
      return tabId === undefined ? undefined : deps.ask(window, tabId, spec, options)
    })().catch((error: unknown) => {
      console.error('[confirm-sheet] an anchored confirmation could not be asked:', error)
      return undefined
    })
    const answer = opened.then(async (confirmation): Promise<AnchoredAnswer> => {
      const result = confirmation === undefined ? 'cancelled' : await confirmation.answer
      // Confirm leaves the sheet up, waiting for the Account: the place is kept until the confirmation ends.
      if (result !== 'confirm') release()
      return result
    })
    return {
      answer,
      // The wait of an anchored sheet ends as the sheet's does; one that was never asked has nothing to interrupt.
      ...(options?.cancellable === true ? { interrupted: opened.then(async (confirmation) => confirmation?.interrupted === undefined ? await new Promise<never>(() => {}) : await confirmation.interrupted) } : {}),
      failed: async (reason, kind) => {
        const confirmation = await opened
        try { await confirmation?.failed(reason, kind) } finally { release() }
      },
      note: (words) => {
        opened.then((confirmation) => { confirmation?.note?.(words) }).catch((error: unknown) => { console.error('[confirm-sheet] a line under an anchored confirmation could not be shown:', error) })
      },
      finish: () => {
        release()
        opened.then((confirmation) => { confirmation?.finish() }).catch((error: unknown) => { console.error('[confirm-sheet] closing an anchored confirmation failed:', error) })
      }
    }
  }
}

const OPEN_TIMEOUT_MS = 15_000

const isWalletPage = (url: string): boolean => url === 'orivon://wallet' || url.startsWith('orivon://wallet/')

/**
 * The real opener: a tab of the anchor page is brought to the front, else any other wallet tab, asked where it stands (a load of another document would lose what the person typed there
 * and end what they were confirming), else the shell's own call opens the page (`createTab` refuses an `orivon:` address and leaves a blank tab), and the page is waited for. A window too
 * full to open it leaves another page in front, which is no place to ask.
 */
export async function openAnchorTab (window: ShellWindow): Promise<string | undefined> {
  const { tabs } = window
  const before = tabs.getState().tabs
  const existing = before.find((tab) => tab.displayUrl === ANCHOR_URL || tab.url === ANCHOR_URL) ?? before.find((tab) => isWalletPage(tab.displayUrl) || isWalletPage(tab.url))
  if (existing !== undefined) tabs.activateTab(existing.id)
  else tabs.openInternal('wallet', '/activity')
  const now = tabs.getState()
  const shown = now.tabs.find((tab) => tab.id === now.activeTabId)
  if (shown === undefined) return undefined
  if (existing === undefined && before.some((tab) => tab.id === shown.id)) return undefined
  const tabId = shown.id
  const contents = tabs.liveWebContents(tabId)
  if (contents === undefined) return undefined
  if (contents.isLoading()) {
    await new Promise<void>((resolve) => {
      const done = (): void => {
        clearTimeout(timer)
        contents.removeListener('did-stop-loading', done)
        contents.removeListener('destroyed', done)
        resolve()
      }
      const timer = setTimeout(done, OPEN_TIMEOUT_MS)
      contents.once('did-stop-loading', done)
      contents.once('destroyed', done)
    })
  }
  return tabs.getState().tabs.some((tab) => tab.id === tabId) ? tabId : undefined
}

let bound: AskAnchored | undefined

/** What the wallet calls. Until the shell binds the real one the answer is `cancelled`: nothing is asked and nothing signed. */
export const askConfirmationAnchored: AskAnchored = (spec, caller, options) => bound === undefined ? refusedAnchored('cancelled') : bound(spec, caller, options)

export function bindAskAnchored (ask: AskAnchored | undefined): void {
  bound = ask
}
