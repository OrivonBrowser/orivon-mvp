// What one call of a wallet code resolves before it does anything: whom the router says it serves, the address that
// caller was given for the code, the Account that holds its key and the key's public half. The caller is the principal
// the router derived, never a word the call carried, and the key's path and scheme come from that caller's address choice.
import { fail } from '../../broker/errors.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import { WALLET_SERVED_INTERNALS, parsePrincipal } from '../../broker/policy/principal.js'
import type { AccountProvider, CallScope } from '../../wallet/account.js'
import { isChoicePrincipal } from '../../wallet/address-groups.js'
import type { CoreCrypto, SigningSource } from '../../wallet/crypto.js'
import type { SiteAddress } from '../../wallet/triage.js'
import type { ProviderContext, ServedParties } from '../standards/standard-router.js'
import { isOwnSend, rootOf } from './asking-place.js'
import type { NeedsSetupNotice } from './needs-setup-notice.js'
import { OWN_SEND_CODES } from './send-book.js'
import type { WalletService } from './wallet-service.js'

/** The public key an Account holds at a path, asked with a scheme; null when it will not say. */
export type ReadKey = (scheme: string, path: string) => Promise<Uint8Array | null>

/** A key this call already asked the Account for: the key it gave, null when it gave none, undefined when it was never asked. Reading it asks nobody. */
export type PinnedKey = (scheme: string, path: string) => Uint8Array | null | undefined

export interface Session {
  readonly parties: ServedParties
  /** The calling Principal: whose address, choice and log line this is. */
  readonly principal: string
  /** The principal whose request the whole chain serves. */
  readonly root: string
  readonly address: SiteAddress
  readonly account: AccountProvider
  readonly publicKey: Uint8Array
  /** The address, spelled as the Crypto spells it. */
  readonly text: string
  readonly source: SigningSource
  /**
   * The public key the Account gives at a scheme and path; null when it gives none. The Account is asked once for each key in a call, and the first answer, a refusal as well, is the one
   * every later read of it gets and the one `pinned` holds.
   */
  readonly readKey: ReadKey
  /** The keys `readKey` has been asked for in this call, as the Account answered them, read without asking anyone: what the wallet's checks of an answer are held to. */
  readonly pinned: PinnedKey
  /** What every question this call puts to the Account is asked in: the call it serves, and a signal `stop` fires. */
  readonly scope?: CallScope
  /** Ends every question in `scope` that is still waiting: the person's Cancel on the sheet, or the page leaving. */
  readonly stop?: () => void
}

/** The scope of the questions one call puts to an Account: they end with the call, and `stop` ends them sooner. */
export function scopeOf (context: ProviderContext): { readonly scope: CallScope, readonly stop: () => void } {
  const ended = new AbortController()
  return { scope: { serving: context, signal: ended.signal }, stop: () => { ended.abort() } }
}

/**
 * The keys of `account`, one reader for whatever the wallet needs to know of them: which scripts are the person's, and whether an answer was signed by them.
 * A reader made for a call asks in that call's `scope`, so it ends with the call; one made for nobody is ended by the router's longest call alone.
 */
export function keyReaderOf (account: AccountProvider, accountId: string, scope?: CallScope): ReadKey {
  return async (scheme, path) => {
    const key = await account.accountGetKey(accountId, { scheme, path }, scope).catch(() => null)
    return key?.ok === true ? key.publicKey : null
  }
}

/**
 * `read` made to ask the Account once for each key: the first answer to a scheme and path is kept, a refusal as well, and every later read, and `pinned`, gets it. The sheet and the
 * check of an answer therefore speak of the same keys, and the check asks the Account nothing it could refuse or fail to answer after the person confirmed. `seed` is a key the
 * call has read already.
 */
export function pinningKeys (read: ReadKey, seed?: { readonly scheme: string, readonly path: string, readonly key: Uint8Array }): { readonly readKey: ReadKey, readonly pinned: PinnedKey } {
  const nameOf = (scheme: string, path: string): string => `${scheme}\n${path}`
  const asked = new Map<string, Promise<Uint8Array | null>>()
  const held = new Map<string, Uint8Array | null>()
  if (seed !== undefined) {
    asked.set(nameOf(seed.scheme, seed.path), Promise.resolve(seed.key.slice()))
    held.set(nameOf(seed.scheme, seed.path), seed.key.slice())
  }
  return {
    readKey: async (scheme, path) => {
      const name = nameOf(scheme, path)
      let pending = asked.get(name)
      if (pending === undefined) {
        pending = read(scheme, path).catch(() => null).then((key) => { held.set(name, key); return key })
        asked.set(name, pending)
      }
      return (await pending)?.slice() ?? null
    },
    pinned: (scheme, path) => {
      const key = held.get(nameOf(scheme, path))
      return key === undefined || key === null ? key : key.slice()
    }
  }
}

/** Whose key an Account gives under a scheme at the path of the caller's address: the address's own, another, or none. */
export type KeyUnder = (scheme: string) => Promise<'own' | 'other' | 'none'>

/** One key in either form an Account gives it in: the 33 bytes of a compressed point, or its 32 without the parity. */
function isSameKey (a: Uint8Array, b: Uint8Array): boolean {
  const [long, short] = a.length < b.length ? [b, a] : [a, b]
  const parity = long.length === 33 && short.length === 32 ? 1 : 0
  return long.length === short.length + parity && short.every((byte, at) => byte === long[at + parity])
}

/**
 * Tells whether a request at the path of the caller's address is still for the caller's key when it names another scheme than the one the address was read with. An Account gives a
 * key only under a scheme and path its descriptors serve, so a key of another kind at the same path is `other` and a scheme it does not sign with there is `none`.
 */
export const keyUnder = (session: Pick<Session, 'publicKey' | 'readKey'> & { readonly address: Pick<SiteAddress, 'path'> }): KeyUnder => async (scheme) => {
  const key = await session.readKey(scheme, session.address.path)
  if (key === null) return 'none'
  return isSameKey(key, session.publicKey) ? 'own' : 'other'
}

export interface SessionDeps {
  readonly service: Pick<WalletService, 'siteAddress' | 'accountOf'>
  readonly partiesOf: (context: ProviderContext) => ServedParties | undefined
  /** Tells the person, on the tab of the page, that the Account a call to sign would use needs setup. Left out, the reason reaches a report and the Account's row alone. */
  readonly needsSetup?: NeedsSetupNotice
}

/** Throws when the call's answer is no longer wanted: its deadline came, or the page cancelled it. */
export function mustBeWanted (context: Pick<ProviderContext, 'signal'>): void {
  if (context.signal.aborted) throw fail('closed', 'the call is no longer wanted')
}

/**
 * Whom a call of `code` serves. A context the router did not hand out serves no one, and a caller the wallet keeps no address for is refused. A call made for
 * the wallet page's own send is answered on the codes that send signs through and on no other: Nostr and every code a send does not use are denied it here,
 * so a provider that never looks in the send book cannot be used under the own send's name.
 */
export function partiesOfCall (deps: Pick<SessionDeps, 'partiesOf'>, context: ProviderContext, code: string): ServedParties {
  const parties = deps.partiesOf(context)
  if (parties === undefined) {
    console.warn(`[wallet] a call of ${code} is not one the router made`)
    throw fail('unavailable', 'no provider can answer this call now')
  }
  // The payments caller is an internal principal the wallet answers as it answers a site: with the main address, on the
  // site's behalf, and only for a call main made through `callInternal`, never for a call whose caller merely carries that name.
  const actsForSite = parties.internal === true && WALLET_SERVED_INTERNALS.includes(parties.caller)
  if (!actsForSite && (!isChoicePrincipal(parties.caller) || parsePrincipal(parties.caller) === null)) throw fail('denied', 'this call is not allowed')
  if (isOwnSend(parties) && !OWN_SEND_CODES.has(code)) throw fail('denied', 'this call is not allowed')
  return parties
}

/** The Accounts a report was told of, per set of deps: an Account that needs setup is said once, and again if it works in between. */
const told = new WeakMap<object, Set<string>>()

/**
 * The page that asked is answered `unavailable` in the router's one wording, which names no provider, so the reason reaches the person by other ways: the notice on the page's
 * tab when the call is to sign (`openSession`), the row of the Account on the Integrations page, and a report note, fixed words and no name, once for as long as the Account
 * needs setup. The sheet says it when one is open (`sign-flow.ts`).
 */
function tellNeedsSetup (deps: SessionDeps, accountEntryId: string): void {
  const entries = told.get(deps) ?? new Set<string>()
  told.set(deps, entries)
  if (!entries.has(accountEntryId)) {
    entries.add(accountEntryId)
    noteProblem({ area: 'wallet', summary: 'A site asked to use an Account that needs setup, and was refused. Open the Integrations page and read the row of the Account to see why.', code: 'account-needs-setup', detail: 'an installed Account answered needs-setup' })
  }
}

/** What a call opens a session for: only an address, or a key to sign, encrypt or decrypt with. A site that asks for the second of an Account that needs setup is told on its tab. */
export type SessionUse = 'address' | 'key'

export interface SessionOptions {
  /**
   * Sign from the address of the site the chain serves, rather than the caller's own. A plan of storage an integration asks for a site pays from that site's address,
   * as the site's own storage does, and the integration only ever sees the hashes of the transactions. A call whose chain has no site at its root, an integration on its
   * own behalf or one nested under another integration, is refused before any sheet: the address it would pay from is the integration's, and the sheet would name no site.
   * The `series` group of `ETH_0_1` (section `write`) signs from the caller's own address and has no such rule. No profile of the code lists it alone, so it is not reachable apart from
   * the code's other groups; a profile of its own for `series` would give its call this rule too, or the reach checks (`standingKnowledge`) would have to refuse the group.
   */
  readonly forSite?: true
}

export async function openSession (deps: SessionDeps, crypto: Pick<CoreCrypto, 'addressFromKey'>, code: string, context: ProviderContext, use: SessionUse = 'address', options: SessionOptions = {}): Promise<Session> {
  const parties = partiesOfCall(deps, context, code)
  const principal = parties.caller
  if (options.forSite === true && parsePrincipal(rootOf(parties))?.kind !== 'site') {
    noteProblem({ area: 'wallet', summary: 'An integration asked the wallet to pay a plan with no site behind the call, and was refused.', code: 'plan-without-site', detail: `principal ${principal}` })
    throw fail('denied', 'this call is not allowed')
  }
  const addressOf = options.forSite === true && parties.onBehalfOf !== undefined ? rootOf(parties) : principal
  const found = await deps.service.siteAddress(addressOf, code)
  mustBeWanted(context)
  if (!found.ok) {
    // The page is told one wording for every way there is no address; the reason (a fixed word, no name) is for the report.
    console.warn(`[wallet] a call of ${code} found no address: ${found.reason}`)
    throw fail('unavailable', 'no provider can answer this call now')
  }
  const { address } = found
  const account = deps.service.accountOf(address.accountEntryId)
  if (account === undefined) {
    console.warn(`[wallet] a call of ${code} found no Account behind its address`)
    throw fail('unavailable', 'no provider can answer this call now')
  }
  const { scope, stop } = scopeOf(context)
  const key = await account.accountGetKey(address.accountId, { scheme: address.scheme, path: address.path }, scope)
  mustBeWanted(context)
  if (!key.ok) {
    if (key.reason === 'needs-setup') {
      tellNeedsSetup(deps, address.accountEntryId)
      if (use === 'key') await deps.needsSetup?.(parties, context)
    }
    console.warn(`[wallet] a call of ${code} was refused its key by the Account: ${key.reason}`)
    throw fail('unavailable', 'no provider can answer this call now')
  }
  told.get(deps)?.delete(address.accountEntryId)
  const text = await crypto.addressFromKey(key.publicKey, { path: address.path, ...(address.format === undefined ? {} : { format: address.format }) })
  if (text === null) {
    console.warn(`[wallet] a call of ${code} found no address spelled for its key`)
    throw fail('unavailable', 'no provider can answer this call now')
  }
  return {
    parties,
    principal,
    root: rootOf(parties),
    address,
    account,
    publicKey: key.publicKey,
    text,
    source: { accountId: address.accountId, path: address.path, scheme: address.scheme, address: text },
    ...pinningKeys(keyReaderOf(account, address.accountId, scope), { scheme: address.scheme, path: address.path, key: key.publicKey }),
    scope,
    stop
  }
}

/** Whether the Account still holds the same key at the path the person confirmed: `needs-setup` when it answers that it cannot be trusted with a key now, `unread` when it gives none (locked, gone, silent). */
export async function heldKeyState (session: Pick<Session, 'address' | 'account' | 'publicKey' | 'scope'>): Promise<'same' | 'changed' | 'needs-setup' | 'unread'> {
  const { address } = session
  const key = await session.account.accountGetKey(address.accountId, { scheme: address.scheme, path: address.path }, session.scope).catch(() => null)
  if (key === null || !key.ok) return key?.reason === 'needs-setup' ? 'needs-setup' : 'unread'
  return key.publicKey.length === session.publicKey.length && key.publicKey.every((byte, at) => byte === session.publicKey[at]) ? 'same' : 'changed'
}
