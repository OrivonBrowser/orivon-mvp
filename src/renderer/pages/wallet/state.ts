// What the page knows that outlives a view: whether this is a private window and whether the wallet is open there, whether
// a keyring is behind the accounts, and the account rows as main last sent them. A change main announces makes the page ask
// again; nothing here touches the DOM.
import { internalBridge } from '../shared/bridge.js'
import type { OrivonInternal } from '../shared/bridge.js'
import type { AccountRow } from './types.js'

interface ContextReply {
  readonly isPrivate: boolean
  readonly available: boolean
  readonly keyring: boolean
}

const wholeCount = (value: unknown): number => typeof value === 'number' && value > 0 ? Math.floor(value) : 0

const namesOf = (value: unknown): readonly string[] => Array.isArray(value) ? value.filter((name): name is string => typeof name === 'string') : []

function blockedOf (value: unknown): PageState['blocked'] {
  if (typeof value !== 'object' || value === null) return undefined
  const { cause, copy } = value as { cause?: unknown, copy?: unknown }
  if (cause !== 'form' && cause !== 'read') return undefined
  return typeof copy === 'string' ? { cause, copy } : { cause }
}

export class PageState {
  isPrivate = false
  available = true
  keyring = true
  accounts: readonly AccountRow[] = []
  /** How many saved accounts the file keeps that this version does not use. */
  unreadable = 0
  /** Set while the file that holds the accounts is left as it is: why, and the copy kept beside it. */
  blocked: { readonly cause: 'form' | 'read', readonly copy?: string } | undefined
  /** The files of saved accounts that were set aside, by name. */
  asides: readonly string[] = []
  /** How many Accounts that are no longer installed have their saved keys kept for now. */
  sparedKeys = 0
  /** Set while the file of the keys saved for installed Accounts is left as it is: why, and the copy kept beside it. */
  keysBlocked: PageState['blocked']
  /** The files of saved Account keys that were set aside, by name. */
  keyAsides: readonly string[] = []
  version = 0
  private readonly listeners = new Set<() => void>()

  constructor (readonly bridge: OrivonInternal = internalBridge()) {}

  async load (): Promise<void> {
    await this.fetch()
    this.bridge.onEvent((topic) => { if (topic === 'wallet.changed') this.notify() })
  }

  /** Reads the context and the accounts again. A reply that is not what was asked leaves what the page holds. */
  async fetch (): Promise<void> {
    const context = await this.bridge.request('wallet', { type: 'context' }) as ContextReply | undefined
    if (context !== undefined && typeof context.isPrivate === 'boolean') {
      this.isPrivate = context.isPrivate
      this.available = context.available === true
      this.keyring = context.keyring === true
    }
    const list = await this.bridge.request('wallet', { type: 'list' }) as { accounts?: readonly AccountRow[], unreadable?: unknown, blocked?: unknown, asides?: unknown, sparedKeys?: unknown, keysBlocked?: unknown, keyAsides?: unknown } | undefined
    if (list !== undefined && Array.isArray(list.accounts)) {
      this.accounts = list.accounts
      this.unreadable = wholeCount(list.unreadable)
      this.blocked = blockedOf(list.blocked)
      this.asides = namesOf(list.asides)
      this.sparedKeys = wholeCount(list.sparedKeys)
      this.keysBlocked = blockedOf(list.keysBlocked)
      this.keyAsides = namesOf(list.keyAsides)
    }
  }

  /** The reply of main. A call that fails is a refusal like any other, and says nothing of what it carried. */
  async request<T> (type: string, body: object = {}): Promise<T> {
    try {
      return await this.bridge.request('wallet', { ...body, type }) as T
    } catch {
      return { ok: false, reason: 'failed' } as T
    }
  }

  async openPage (page: string, path: string): Promise<void> {
    try {
      await this.bridge.request('pages', { type: 'open', page, path })
    } catch {
      // The page stays where it is.
    }
  }

  /** Called when main says something under the page changed. Returns the removal. */
  onChange (listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private notify (): void {
    this.version += 1
    for (const listener of this.listeners) listener()
  }
}
