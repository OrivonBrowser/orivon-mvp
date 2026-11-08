// The notice a page is shown instead of a connect when no Account can answer in its window, or instead of a signature when the Account it would sign with needs setup,
// and the one function every wallet shim and code call reaches for it, so the words are written once. It resolves when the person closes it, or when its signal ends (the page left,
// or the question's own time ran out): a page that is declined at once could tell a window with no wallet from a person who is slow to
// answer. A repeat request from the same tab joins the open notice. The caller records the Not now that closing it stands for.
import type { CodeGrantCaller } from '../../broker/use-contracts.js'
import type { QuestionResult, QuestionSpec } from '../shell/question/question-spec.js'
import { formatOriginForDisplay } from '../consent/grant-prompt-origin.js'

/** Why the window has no Account to answer, decided in main from the window's runtime and the wallet's own state, never from a page or a renderer flag. */
export type WalletUnavailable = 'private' | 'needs-keyring' | 'no-account' | 'needs-setup'

export const PRIVATE_WINDOW_WORDS = 'The Orivon wallet is not available in a private window.'
export const KEYRING_WORDS = 'Your wallet needs an OS keyring. Orivon could not find one, so it did not create an account.'
export const NO_ACCOUNT_WORDS = 'Your wallet has no account.'
export const NEEDS_SETUP_WORDS = 'An Account this site asked to use needs setup, so its request was not carried out.'
const NEEDS_SETUP_HINT = 'Open the Integrations page and read the row of the Account to see why.'
const PRIVATE_HINT = "To use an Account here, turn on 'Allow in private windows' for it in a normal window."
export const IMPORT_ADDRESS = 'orivon://wallet/import'
export const WALLET_ADDRESS = 'orivon://wallet'
export const ACCOUNTS_ADDRESS = 'orivon://integrations/type/account'

/** The question for one case. The origin is shown as every other question shows it, computed from the committed address. */
export function noticeSpec (reason: WalletUnavailable, origin: string): QuestionSpec {
  const shown = formatOriginForDisplay(origin)
  switch (reason) {
    case 'private': return { kind: 'notice', message: PRIVATE_WINDOW_WORDS, detail: PRIVATE_HINT, origin: shown, buttons: ['Close'], cancelId: 0 }
    case 'needs-keyring': return { kind: 'notice', message: KEYRING_WORDS, origin: shown, buttons: ['Import a recovery phrase', 'Close'], cancelId: 1 }
    case 'no-account': return { kind: 'notice', message: NO_ACCOUNT_WORDS, origin: shown, buttons: ['Open wallet', 'Close'], cancelId: 1 }
    case 'needs-setup': return { kind: 'notice', message: NEEDS_SETUP_WORDS, detail: NEEDS_SETUP_HINT, origin: shown, buttons: ['Open Integrations', 'Close'], cancelId: 1 }
  }
}

export interface WalletNoticeDeps {
  /** Puts a question to the person in the asking tab (`askCaller`); an aborted signal withdraws it as a way out. */
  readonly ask: (caller: CodeGrantCaller | undefined, spec: QuestionSpec, signal: AbortSignal) => Promise<QuestionResult>
  /** Opens an address in a new tab beside the one that asked. */
  readonly openTab: (url: string, caller: CodeGrantCaller | undefined) => void
}

/** Shows the notice in the caller's tab and resolves when it is closed, or when `signal` says the page no longer waits. Never rejects. */
export type WalletNotice = (reason: WalletUnavailable, origin: string, caller: CodeGrantCaller, signal: AbortSignal) => Promise<void>

interface Open {
  readonly done: Promise<void>
  readonly withdraw: AbortController
  waiting: number
}

export function createWalletNotice (deps: WalletNoticeDeps): WalletNotice {
  const open = new Map<unknown, Open>()
  const keyOf = (caller: CodeGrantCaller, origin: string): unknown => caller.id ?? `${origin}\0${String(caller.contents?.())}`

  const show = (reason: WalletUnavailable, origin: string, caller: CodeGrantCaller, withdraw: AbortController, ended: () => void): Promise<void> =>
    deps.ask(caller, noticeSpec(reason, origin), withdraw.signal).then(
      (result) => {
        if (result.clicked !== true) return
        if (reason === 'needs-keyring' && result.response === 0) deps.openTab(IMPORT_ADDRESS, caller)
        else if (reason === 'no-account' && result.response === 0) deps.openTab(WALLET_ADDRESS, caller)
        else if (reason === 'needs-setup' && result.response === 0) deps.openTab(ACCOUNTS_ADDRESS, caller)
      },
      (error: unknown) => { console.error('[wallet] the notice could not be shown:', error) }
    ).then(ended)

  return async (reason, origin, caller, signal) => {
    const key = keyOf(caller, origin)
    let shown = open.get(key)
    if (shown === undefined) {
      const withdraw = new AbortController()
      const created: Open = { done: show(reason, origin, caller, withdraw, () => { if (open.get(key) === created) open.delete(key) }), withdraw, waiting: 0 }
      open.set(key, created)
      shown = created
    }
    const joined = shown
    joined.waiting += 1
    let leave: (() => void) | undefined
    const gone = new Promise<void>((resolve) => {
      if (signal.aborted) resolve()
      else {
        leave = resolve
        signal.addEventListener('abort', leave, { once: true })
      }
    })
    try {
      await Promise.race([joined.done, gone])
    } finally {
      if (leave !== undefined) signal.removeEventListener('abort', leave)
      joined.waiting -= 1
      if (joined.waiting === 0 && open.get(key) === joined) {
        open.delete(key)
        joined.withdraw.abort()
      }
    }
  }
}
