// What the wallet page may ask of the accounts of this profile: the list, a new account, an imported phrase, showing a
// phrase and copying it, marking an account backed up, renaming it, removing it, and setting aside a file of accounts that this version cannot read. A request is data from a document, so
// every field is checked, and the page is trusted with none of the decisions: showing a phrase asks the person from
// here and answers words only after the press; a copy takes the account alone and re-reads the words here; a new
// account's words are made here and saved here. Pure over the services it is handed; ./wallet-domain-runner.ts builds
// them from Electron. README.md's Design notes say why each rule below holds.
import { randomUUID } from 'node:crypto'
import { newPhrase } from '../../wallet/keys/mnemonic.js'
import { VAULT_ACCOUNT_WORDS } from '../integrations/builtins/passwords.js'
import type { InternalCaller, InternalDomain } from '../pages/internal-ipc.js'
import { secretClipboard } from '../passwords/secret-clipboard.js'
import type { ClipboardAccess, SecretClipboard } from '../passwords/secret-clipboard.js'
import type { QuestionResult, QuestionSpec } from '../shell/question/question-spec.js'
import type { Served } from './account-connections.js'
import type { AccountKeyPins, PinsBlock } from './account-key-pins.js'
import { MNEMONIC_ACCOUNT_WORDS } from './builtins.js'
import type { CreateResult, Keystore, KeystoreAccountInfo, KeystoreBlock, KeystoreRefusal, RemoveOutcome } from './keystore.js'
import { SEND_REQUESTS, sendRequests } from './wallet-send-domain.js'
import type { SendHost, SendRefusal, SendRequest } from './wallet-send-domain.js'
import { SITE_REQUESTS, siteRequests } from './wallet-sites-domain.js'
import type { SiteHost, SiteRefusal, SiteRequest } from './wallet-sites-domain.js'

/** How long a shown phrase stays copyable and on the page. */
export const REVEAL_WINDOW_MS = 60_000
/** How long a copied phrase stays on the clipboard: shorter than a password, because it is worth more. */
export const PHRASE_CLEAR_MS = 30_000
const MAX_ID = 64

const SHOWN = 1

/** The clipboard a phrase is copied through: an instance of its own that clears after `PHRASE_CLEAR_MS`. `later` is for a test. */
export function phraseClipboard (access: ClipboardAccess, later?: (run: () => Promise<void>, ms: number) => void): SecretClipboard {
  return secretClipboard(access, later, PHRASE_CLEAR_MS)
}

export interface VaultCard {
  readonly id: string
  readonly name: string
}

export interface WalletHost {
  readonly keystore: Pick<Keystore, 'open' | 'list' | 'unusableCount' | 'keepsRecordOf' | 'blocked' | 'asides' | 'startAgain' | 'hasKeyring' | 'importPhrase' | 'phraseOf' | 'rename' | 'markBackedUp' | 'remove'>
  /** This process is a private window's. */
  readonly privateSession: boolean
  /** In a private window: whether the person allowed the built-in Account there. */
  readonly allowedInPrivate: () => boolean
  /** The saved-passwords Account, a card with no phrase, when the registry holds it. */
  readonly vault: () => VaultCard | undefined
  readonly clipboard: Pick<SecretClipboard, 'copy'>
  /** Asks the person on the tab the page is in; a way out of the question answers with its cancel button. */
  readonly ask: (caller: InternalCaller, spec: QuestionSpec) => Promise<QuestionResult>
  /** The sites that get their address from an account, found while the account still exists. */
  readonly serving: (accountId: string) => Promise<readonly Served[]>
  /** Ends the grants and drops the choices of those sites. */
  readonly forget: (served: readonly Served[]) => void
  /** Lets the signer drop what it holds, so a removed account's key does not wait for the idle lock. */
  readonly lockSigner: () => void
  /** What the addresses, connections and activity views read and change. Left out, those requests are not answered. */
  readonly sites?: SiteHost
  /** What the send form reads and keeps. Left out, its requests are not answered. */
  readonly send?: SendHost
  /** How many Accounts that are no longer installed have their saved keys kept for now (`AccountKeyPins.sparedCount`). */
  readonly sparedKeys?: () => number
  /** The file of the first key each installed Account answered: why it is left as it is, the copies beside it, and the one move the person may ask for. Left out, the page says nothing of it. */
  readonly keys?: Pick<AccountKeyPins, 'blocked' | 'asides' | 'startAgain'>
  readonly now?: () => number
  readonly newId?: () => string
  readonly newPhrase?: () => string
}

/** What the page draws of one account: never a seal and never a word. */
export interface AccountRow {
  readonly id: string
  readonly kind: 'phrase' | 'vault'
  readonly name: string
  readonly type: string
  readonly createdAt: number
  readonly backedUp: boolean
  readonly locked: boolean
  /** False for an account that lasts until Orivon closes. */
  readonly persisted: boolean
}

export type WalletRefusal =
  | 'private' | 'unknown-account' | 'no-phrase' | 'cancelled' | 'busy' | 'locked' | 'no-reveal' | 'unknown-create'
  | 'invalid-phrase' | 'invalid-label' | 'too-many' | 'too-many-kept' | 'too-large' | 'not-saved' | 'unreadable-file' | 'nothing-to-set-aside' | 'not-moved' | 'failed' | SiteRefusal | SendRefusal
type Refusal = { readonly ok: false, readonly reason: WalletRefusal }

interface Request {
  readonly type?: unknown
  readonly id?: unknown
  readonly label?: unknown
  readonly words?: unknown
  readonly createId?: unknown
}

interface Reveal {
  readonly accountId: string
  readonly until: number
}

interface Pending {
  readonly createId: string
  readonly phrase: string
}

const refuse = (reason: WalletRefusal): Refusal => ({ ok: false, reason })
const validId = (value: unknown): value is string => typeof value === 'string' && value !== '' && value.length <= MAX_ID

const KEYSTORE_REFUSALS: Readonly<Record<KeystoreRefusal, WalletRefusal>> = {
  'private-session': 'private', 'no-keyring': 'not-saved', 'unreadable-file': 'unreadable-file', 'too-many': 'too-many', 'too-many-kept': 'too-many-kept', 'too-large': 'too-large',
  'invalid-phrase': 'invalid-phrase', 'invalid-label': 'invalid-label', 'not-saved': 'not-saved', 'unknown-account': 'unknown-account'
}
const fromKeystore = (reason: KeystoreRefusal): Refusal => refuse(KEYSTORE_REFUSALS[reason])

const shortName = (name: string): string => name.length > 40 ? `${name.slice(0, 39)}…` : name

function showQuestion (name: string): QuestionSpec {
  return {
    kind: 'consent',
    title: `Show the recovery phrase of ${shortName(name)}?`,
    message: 'Anyone who sees these words can take everything this account holds. Make sure nobody is watching your screen.',
    warning: true,
    buttons: ['Cancel', 'Show phrase (press twice)'],
    cancelId: 0,
    guarded: [SHOWN],
    doublePress: [SHOWN],
    focus: 'dialog'
  }
}

/** What the removal says of a record of the account that another version of Orivon wrote and this one cannot read: it stays, and the person is told where it can go. */
const STAYS_WORDS = 'The file also holds a record of this account that another version of Orivon wrote and this one cannot read. It stays in the file, and can be removed with that version.'

function removeQuestion (name: string, backedUp: boolean, stays: boolean): QuestionSpec {
  return {
    kind: 'confirm',
    title: `Remove ${shortName(name)} from this browser?`,
    message: `Sites connected to it are disconnected. Without its recovery phrase, what it holds is lost.${stays ? ` ${STAYS_WORDS}` : ''}`,
    warning: true,
    buttons: ['Cancel', backedUp ? 'Remove account' : 'Remove account (press twice)'],
    cancelId: 0,
    guarded: [SHOWN],
    ...(backedUp ? {} : { doublePress: [SHOWN] }),
    focus: 'dialog'
  }
}

function startAgainQuestion (): QuestionSpec {
  return {
    kind: 'confirm',
    title: 'Set the saved accounts aside and start again?',
    message: 'The file that holds your accounts is not one this version of Orivon can read. It is moved aside and kept beside the new one, in the wallet folder of your profile, as keystore.json.unreadable- and a number. Nothing is deleted, and a version of Orivon that can read it can use it again. The accounts in it are not available here until then.',
    warning: true,
    buttons: ['Cancel', 'Set aside and start again (press twice)'],
    cancelId: 0,
    guarded: [SHOWN],
    doublePress: [SHOWN],
    focus: 'dialog'
  }
}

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
  const { keystore } = host
  const now = host.now ?? Date.now
  const reveals = new WeakMap<object, Reveal>()
  const pending = new WeakMap<object, Pending>()
  const asking = new WeakSet<object>()
  const sites = host.sites === undefined ? undefined : siteRequests(host.sites)
  const sends = host.send === undefined ? undefined : sendRequests(host.send)

  const available = (): boolean => !host.privateSession || host.allowedInPrivate()

  const row = (account: KeystoreAccountInfo): AccountRow => ({
    id: account.id, kind: 'phrase', name: account.label, type: MNEMONIC_ACCOUNT_WORDS, createdAt: account.createdAt,
    backedUp: account.backedUp, locked: account.locked, persisted: account.persisted
  })

  async function list (): Promise<{ readonly accounts: readonly AccountRow[], readonly unreadable?: number, readonly blocked?: KeystoreBlock, readonly asides?: readonly string[], readonly sparedKeys?: number, readonly keysBlocked?: PinsBlock, readonly keyAsides?: readonly string[] }> {
    if (!available()) return { accounts: [] }
    await keystore.open()
    const rows = keystore.list().map(row)
    const vault = host.privateSession ? undefined : host.vault()
    const blocked = keystore.blocked()
    // While the file is left as it is, the panel about it names its copy; the copies are listed once it is settled.
    const asides = host.privateSession || blocked !== undefined ? [] : keystore.asides()
    const sparedKeys = host.sparedKeys?.() ?? 0
    const keysBlocked = host.keys?.blocked()
    const keyAsides = host.privateSession || keysBlocked !== undefined ? [] : host.keys?.asides() ?? []
    // `unreadable` is how many saved accounts the file keeps that this version cannot use, so that the page can say why a list is shorter than the file. `blocked` says the
    // whole file is left as it is, and `asides` names the copies of files set aside beside it.
    return {
      accounts: vault === undefined ? rows : [...rows, { id: vault.id, kind: 'vault', name: vault.name, type: VAULT_ACCOUNT_WORDS, createdAt: 0, backedUp: true, locked: false, persisted: true }],
      unreadable: keystore.unusableCount(),
      ...(blocked === undefined ? {} : { blocked }),
      ...(asides.length === 0 ? {} : { asides }),
      ...(sparedKeys > 0 ? { sparedKeys } : {}),
      ...(keysBlocked === undefined ? {} : { keysBlocked }),
      ...(keyAsides.length === 0 ? {} : { keyAsides })
    }
  }

  /** The account a request names, when it is a recovery-phrase account of the keystore; otherwise the reason it is not. */
  async function phraseAccount (id: unknown): Promise<KeystoreAccountInfo | Refusal> {
    if (!validId(id)) return refuse('unknown-account')
    if (id === host.vault()?.id) return refuse('no-phrase')
    await keystore.open()
    return keystore.list().find((account) => account.id === id) ?? refuse('unknown-account')
  }

  const isRefusal = (found: KeystoreAccountInfo | Refusal): found is Refusal => 'ok' in found

  function openReveal (caller: InternalCaller, id: string): boolean {
    const shown = reveals.get(caller.contents)
    return shown?.accountId === id && now() < shown.until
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

  async function reveal (id: unknown, caller: InternalCaller): Promise<unknown> {
    const account = await phraseAccount(id)
    if (isRefusal(account)) return account
    const answer = await ask(caller, showQuestion(account.label))
    if ('ok' in answer) return answer
    if (!pressed(answer)) return refuse('cancelled')
    const phrase = await keystore.phraseOf(account.id)
    if (!phrase.ok) return refuse(phrase.reason === 'locked' ? 'locked' : phrase.reason === 'private-session' ? 'private' : 'unknown-account')
    reveals.set(caller.contents, { accountId: account.id, until: now() + REVEAL_WINDOW_MS })
    return { ok: true, words: phrase.phrase.split(' '), hideMs: REVEAL_WINDOW_MS }
  }

  async function copy (id: unknown, caller: InternalCaller): Promise<unknown> {
    const account = await phraseAccount(id)
    if (isRefusal(account) && account.reason === 'no-phrase') return account
    if (!validId(id) || !openReveal(caller, id)) return refuse('no-reveal')
    // Read again here: the clipboard gets what the keystore holds, never what the page held or sent.
    const phrase = await keystore.phraseOf(id)
    if (!phrase.ok) return refuse(phrase.reason === 'locked' ? 'locked' : 'unknown-account')
    return await host.clipboard.copy(phrase.phrase) ? { ok: true } : refuse('failed')
  }

  async function markBackedUp (id: unknown, caller: InternalCaller): Promise<unknown> {
    const account = await phraseAccount(id)
    if (isRefusal(account)) return account
    if (!openReveal(caller, account.id)) return refuse('no-reveal')
    const marked = await keystore.markBackedUp(account.id)
    return marked.ok ? { ok: true } : fromKeystore(marked.reason)
  }

  const labelOr = (label: unknown): string => typeof label === 'string' && label.trim() !== '' ? label : `Account ${String(keystore.list().length + 1)}`

  const saved = (made: CreateResult): unknown => made.ok ? { ok: true, id: made.account.id, persisted: made.account.persisted } : fromKeystore(made.reason)

  async function createStart (caller: InternalCaller): Promise<unknown> {
    // Words the person is asked to write down are not made for a file that cannot take the account.
    await keystore.open()
    if (keystore.blocked() !== undefined) return refuse('unreadable-file')
    const createId = (host.newId ?? randomUUID)()
    const phrase = (host.newPhrase ?? newPhrase)()
    pending.set(caller.contents, { createId, phrase })
    return { ok: true, createId, words: phrase.split(' ') }
  }

  async function createConfirm (request: Request, caller: InternalCaller): Promise<unknown> {
    const held = pending.get(caller.contents)
    if (held === undefined || request.createId !== held.createId) return refuse('unknown-create')
    // Taken before anything is awaited, so a second press meets no pending account; put back when only the name was wrong.
    pending.delete(caller.contents)
    await keystore.open()
    // The words are the ones made here; the request holds none to swap in.
    const made = await keystore.importPhrase({ phrase: held.phrase, label: labelOr(request.label), backedUp: true })
    if (!made.ok && made.reason === 'invalid-label') pending.set(caller.contents, held)
    return saved(made)
  }

  async function importPhrase (request: Request): Promise<unknown> {
    if (typeof request.words !== 'string') return refuse('invalid-phrase')
    return saved(await keystore.importPhrase({ phrase: request.words, label: labelOr(request.label), backedUp: true }))
  }

  async function rename (request: Request): Promise<unknown> {
    const account = await phraseAccount(request.id)
    if (isRefusal(account)) return account
    if (typeof request.label !== 'string') return refuse('invalid-label')
    const renamed = await keystore.rename(account.id, request.label)
    return renamed.ok ? { ok: true } : fromKeystore(renamed.reason)
  }

  async function remove (id: unknown, caller: InternalCaller): Promise<unknown> {
    const account = await phraseAccount(id)
    if (isRefusal(account)) return account
    const answer = await ask(caller, removeQuestion(account.label, account.backedUp, keystore.keepsRecordOf(account.id)))
    if ('ok' in answer) return answer
    if (!pressed(answer)) return refuse('cancelled')
    // Found before the account goes: afterwards nothing says which sites it answered for.
    const served = await host.serving(account.id)
    const removed: RemoveOutcome = await keystore.remove(account.id)
    if (!removed.ok) return fromKeystore(removed.reason)
    host.forget(served)
    host.lockSigner()
    reveals.delete(caller.contents)
    return { ok: true }
  }

  async function startAgain (caller: InternalCaller): Promise<unknown> {
    await keystore.open()
    if (keystore.blocked()?.cause !== 'form') return refuse('nothing-to-set-aside')
    const answer = await ask(caller, startAgainQuestion())
    if ('ok' in answer) return answer
    if (!pressed(answer)) return refuse('cancelled')
    const moved = await keystore.startAgain()
    return moved.ok ? { ok: true, copy: moved.copy } : refuse(moved.reason === 'not-blocked' ? 'nothing-to-set-aside' : 'not-moved')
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
        return { isPrivate: host.privateSession, available: available(), keyring: await keystore.hasKeyring() }
      case 'list':
        return await list()
      case 'hide':
        reveals.delete(caller.contents)
        return { ok: true }
      case 'createCancel':
        pending.delete(caller.contents)
        return { ok: true }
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
      case 'reveal': return await reveal(request.id, caller)
      case 'copy': return await copy(request.id, caller)
      case 'backedUp': return await markBackedUp(request.id, caller)
      case 'createStart': return await createStart(caller)
      case 'createConfirm': return await createConfirm(request, caller)
      case 'import': return await importPhrase(request)
      case 'rename': return await rename(request)
      case 'remove': return await remove(request.id, caller)
      case 'startAgain': return await startAgain(caller)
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
        // Nothing of the failure is logged or sent: a phrase may be in what threw.
        console.warn(`[wallet] a request from the wallet page failed: ${typeof request.type === 'string' && (CHANGES.has(request.type) || READS.has(request.type) || SITE_REQUESTS.has(request.type) || SEND_REQUESTS.has(request.type)) ? request.type : 'unknown'}`)
        return refuse('failed')
      }
    }
  }
}

const CHANGES: ReadonlySet<string> = new Set(['reveal', 'copy', 'backedUp', 'createStart', 'createConfirm', 'import', 'rename', 'remove', 'startAgain', 'startKeysAgain'])
const READS: ReadonlySet<string> = new Set(['context', 'list', 'hide', 'createCancel'])
