// What the wallet page may ask of the wallet: the list of its own accounts (the saved-passwords card), the notices about the file of keys saved for installed Accounts and the one move
// the person may ask for of it, and the addresses, connections, activity and send views. The wallet page holds no recovery phrase: an Account that keeps one is an integration, set up,
// backed up and removed in its own page. A request is data from a document, so every field is checked, and the page is trusted with none of the decisions. Pure over the services it
// is handed; ./wallet-domain-runner.ts builds them from Electron. README.md's Design notes say why each rule below holds.
import { VAULT_ACCOUNT_WORDS } from '../integrations/builtins/passwords.js'
import type { InternalCaller, InternalDomain } from '../pages/internal-ipc.js'
import type { QuestionResult, QuestionSpec } from '../shell/question/question-spec.js'
import type { AccountKeyPins, PinsBlock } from './account-key-pins.js'
import { SEND_REQUESTS, sendRequests } from './wallet-send-domain.js'
import type { SendHost, SendRefusal, SendRequest } from './wallet-send-domain.js'
import { SITE_REQUESTS, siteRequests } from './wallet-sites-domain.js'
import type { SiteHost, SiteRefusal, SiteRequest } from './wallet-sites-domain.js'

const SHOWN = 1

export interface VaultCard {
  readonly id: string
  readonly name: string
}

export interface WalletHost {
  /** This process is a private window's. */
  readonly privateSession: boolean
  /** The saved-passwords Account, a card with no phrase, when the registry holds it. */
  readonly vault: () => VaultCard | undefined
  /** Asks the person on the tab the page is in; a way out of the question answers with its cancel button. */
  readonly ask: (caller: InternalCaller, spec: QuestionSpec) => Promise<QuestionResult>
  /** What the addresses, connections and activity views read and change. Left out, those requests are not answered. */
  readonly sites?: SiteHost
  /** What the send form reads and keeps. Left out, its requests are not answered. */
  readonly send?: SendHost
  /** How many Accounts that are no longer installed have their saved keys kept for now (`AccountKeyPins.sparedCount`). */
  readonly sparedKeys?: () => number
  /** The file of the first key each installed Account answered: why it is left as it is, the copies beside it, and the one move the person may ask for. Left out, the page says nothing of it. */
  readonly keys?: Pick<AccountKeyPins, 'blocked' | 'asides' | 'startAgain'>
}

/** What the page draws of one account: never a seal and never a word. */
export interface AccountRow {
  readonly id: string
  readonly kind: 'vault'
  readonly name: string
  readonly type: string
  readonly createdAt: number
}

export type WalletRefusal = 'private' | 'busy' | 'cancelled' | 'nothing-to-set-aside' | 'not-moved' | 'failed' | SiteRefusal | SendRefusal
type Refusal = { readonly ok: false, readonly reason: WalletRefusal }

interface Request {
  readonly type?: unknown
}

const refuse = (reason: WalletRefusal): Refusal => ({ ok: false, reason })

function startKeysAgainQuestion (): QuestionSpec {
  return {
    kind: 'confirm',
    title: 'Set the saved Account keys aside and start again?',
    message: 'The file that holds the first key each installed Account answered is not one this version of Orivon can read. It is moved aside and kept in the wallet folder of your profile, as account-keys.json.unreadable- and a number. Nothing is deleted. From then on every installed Account is held to the first key it answers, as when it was installed: an Account that answers another key than before moves the address a site or your device knows for it, and nothing warns you. Do it only for Accounts you trust.',
    warning: true,
    buttons: ['Cancel', 'Set aside and start again (press twice)'],
    cancelId: 0,
    guarded: [SHOWN],
    doublePress: [SHOWN],
    focus: 'dialog'
  }
}

const pressed = (answer: QuestionResult): boolean => answer.clicked === true && answer.response === SHOWN

export function walletDomain (host: WalletHost): InternalDomain {
  const asking = new WeakSet<object>()
  const sites = host.sites === undefined ? undefined : siteRequests(host.sites)
  const sends = host.send === undefined ? undefined : sendRequests(host.send)

  function list (): { readonly accounts: readonly AccountRow[], readonly sparedKeys?: number, readonly keysBlocked?: PinsBlock, readonly keyAsides?: readonly string[] } {
    const vault = host.privateSession ? undefined : host.vault()
    const sparedKeys = host.sparedKeys?.() ?? 0
    const keysBlocked = host.keys?.blocked()
    const keyAsides = host.privateSession || keysBlocked !== undefined ? [] : host.keys?.asides() ?? []
    return {
      accounts: vault === undefined ? [] : [{ id: vault.id, kind: 'vault', name: vault.name, type: VAULT_ACCOUNT_WORDS, createdAt: 0 }],
      ...(sparedKeys > 0 ? { sparedKeys } : {}),
      ...(keysBlocked === undefined ? {} : { keysBlocked }),
      ...(keyAsides.length === 0 ? {} : { keyAsides })
    }
  }

  /** Asks on the tab the page is in; one question at a time on a tab. */
  async function ask (caller: InternalCaller, spec: QuestionSpec): Promise<QuestionResult | Refusal> {
    if (asking.has(caller.contents)) return refuse('busy')
    asking.add(caller.contents)
    try {
      return await host.ask(caller, spec)
    } finally {
      asking.delete(caller.contents)
    }
  }

  async function startKeysAgain (caller: InternalCaller): Promise<unknown> {
    const { keys } = host
    if (keys?.blocked()?.cause !== 'form') return refuse('nothing-to-set-aside')
    const answer = await ask(caller, startKeysAgainQuestion())
    if ('ok' in answer) return answer
    if (!pressed(answer)) return refuse('cancelled')
    const moved = keys.startAgain()
    return moved.ok ? { ok: true, copy: moved.copy } : refuse(moved.reason === 'not-blocked' ? 'nothing-to-set-aside' : 'not-moved')
  }

  async function run (request: Request, caller: InternalCaller): Promise<unknown> {
    switch (request.type) {
      case 'context':
        return { isPrivate: host.privateSession }
      case 'list':
        return list()
      default:
    }
    // The views of the sites' addresses read the Account's keys and the signing log, which a private window keeps in memory alone: they are refused there.
    if (typeof request.type === 'string' && SITE_REQUESTS.has(request.type)) {
      if (host.privateSession) return refuse('private')
      return sites === undefined ? undefined : await sites(request as SiteRequest, caller, ask)
    }
    // The send form pays from the Account's own addresses and keeps what it looked up: a private window has neither, so nothing is read for it.
    if (typeof request.type === 'string' && SEND_REQUESTS.has(request.type)) {
      if (host.privateSession) return refuse('private')
      return sends === undefined ? undefined : await sends(request as SendRequest, caller)
    }
    // Every change is refused in a private window, before anything is asked or read.
    if (host.privateSession) return typeof request.type === 'string' && CHANGES.has(request.type) ? refuse('private') : undefined
    switch (request.type) {
      case 'startKeysAgain': return await startKeysAgain(caller)
      default: return undefined
    }
  }

  return {
    pages: ['wallet'],
    handle: async (command, caller) => {
      const request = (typeof command === 'object' && command !== null && !Array.isArray(command) ? command : {}) as Request
      try {
        return await run(request, caller)
      } catch {
        // Nothing of the failure is logged or sent: a request may carry what the person typed.
        console.warn(`[wallet] a request from the wallet page failed: ${typeof request.type === 'string' && (CHANGES.has(request.type) || READS.has(request.type) || SITE_REQUESTS.has(request.type) || SEND_REQUESTS.has(request.type)) ? request.type : 'unknown'}`)
        return refuse('failed')
      }
    }
  }
}

const CHANGES: ReadonlySet<string> = new Set(['startKeysAgain'])
const READS: ReadonlySet<string> = new Set(['context', 'list'])
