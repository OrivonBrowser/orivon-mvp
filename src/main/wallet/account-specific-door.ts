// The one way a site's own integration (the Crypto it runs on the fly for that site alone) uses an Account. The Account's module is the
// browser's alone and no page can call it, so this is not a code grant: the integration's host asks for `accountGetKey` and `accountOperate`
// through its channel, and the channel hands the request here instead of to the broker. Three things are decided here and nowhere else.
//   Whose it is. A call serves a site, and only the site the integration runs for: the root of the chain is read, never the nearest caller, so
//   another site that reaches the integration through one that is installed gets neither the Account nor the grant.
//   Whether the person allowed it. The first use asks "Account (specific)" (or, in a window with no Account, shows the notice that none can
//   answer and fails the call once it is closed); the answer is kept apart from every code grant (`account-specific-grant.ts`).
//   What it may ask. A public key of any path of the account the person picked (the privacy cost the question names), and a signature only
//   after the confirmation sheet, for a `digest-*` type at no key `coins.json` names for an official code (`site-coin-request.ts`).
import { MAX_SIGN_PAYLOAD_BYTES } from '../../wallet/account.js'
import { fail } from '../../broker/errors.js'
import type { AccountProvider, SignRequest, SitePins } from '../../wallet/account.js'
import { parsePath } from '../../wallet/key-list.js'
import type { CallContext } from '../../standards/call-context.js'
import type { AccountSpecificAnswer } from '../consent/account-specific-prompt.js'
import type { AccountOption } from '../consent/account-specific-words.js'
import type { AccountSpecificGrant, AccountSpecificGrants, GrantedUnder } from './account-specific-grant.js'
import { siteCoinRequestRefusal } from './site-coin-request.js'

/** The functions of the Account's module this door answers; an integration is told no others exist. */
export const DOOR_FUNCTIONS: readonly string[] = ['accountGetKey', 'accountOperate']
/** The code the door stands in for. */
export const ACCOUNT_CODE = 'ACCOUNT_0_1'
/** The most signatures one integration may have waiting for the person at once. */
export const MAX_SIGNS_IN_FLIGHT = 4

/** An Account the person could pick in this window, with what the question says of it. */
export interface AccountCandidate {
  readonly entryId: string
  readonly accountId: string
  readonly label: string
  /** `this computer`, or the host of the origin an installed Account came from. */
  readonly where: string
  readonly provider: AccountProvider
}

/** What the browser knows of a running on-the-fly integration: the site it runs for, the declaration it runs, and the first coin it answers. */
export interface RunningOnTheFly {
  readonly origin: string
  readonly declarationHash: string
  readonly name: string
  readonly code: string
}

export interface DoorAsk {
  readonly origin: string
  readonly code: string
  readonly accounts: readonly AccountOption[]
  /** The call the question is asked for, which says whose tab to ask in. */
  readonly serves: CallContext
  readonly signal: AbortSignal
}

/** One signature the person is to confirm: the request is the integration's, the facts are decoded from its payload by the coin's own decoder or not at all. */
export interface DoorSignJob {
  readonly principal: string
  readonly origin: string
  readonly code: string
  readonly account: AccountCandidate
  readonly request: SignRequest
  readonly serves: CallContext
  readonly signal: AbortSignal
  /** Where the keys this signature reads are held: the site's share. */
  readonly sitePins?: SitePins
}

export interface AccountSpecificDoorDeps {
  /** Where a key read for the site of `principal` from the Account `entryId` is held. Left out, the Account's own table holds it. */
  readonly sitePins?: (principal: string, entryId: string) => SitePins | undefined
  readonly grants: AccountSpecificGrants
  /** The integration behind `principal` when a site runs it on the fly now; undefined for an installed one or none. Read at every call. */
  readonly facts: (principal: string) => RunningOnTheFly | undefined
  /** The Accounts that answer in this window, the default first. None when the window has none (a private window with no Account allowed there). */
  readonly accounts: () => Promise<readonly AccountCandidate[]>
  readonly ask: (ask: DoorAsk) => Promise<AccountSpecificAnswer>
  /** Shows the notice that no Account is there and resolves once the person closed it. The words belong to the wallet's one notice. */
  readonly notice: (origin: string, serves: CallContext, signal: AbortSignal) => Promise<void>
  /** Asks the person to confirm the signature in the asking tab, and signs on Confirm alone. Rejects `denied` for a rejection. */
  readonly sign: (job: DoorSignJob) => Promise<Uint8Array>
  /** The load the site is on now, which the grant is recorded under; `tab` is the web contents id of the page that started the call, whose document is the load. */
  readonly loadedUnder: (origin: string, tab?: number) => Promise<GrantedUnder | undefined>
  /**
   * A grant already held is asked about again when the page that started the call came over plain HTTP and the grant was given under a load that was checked: true when the person let
   * it stand, false when they took it back; rejects `closed` when the page left. Absent, nothing is asked.
   */
  readonly confirmUse?: ((origin: string, principal: string, serves: CallContext, signal: AbortSignal) => Promise<boolean>) | undefined
  /** Counts against the integration; the reason is a fixed word of this file or the refusal's own words, never an answer's. */
  readonly strike: (principal: string, reason: string) => void
}

export interface DoorCall {
  readonly principal: string
  readonly fn: string
  readonly args: readonly unknown[]
  /** The call the host is answering for, absent when it asked on its own behalf. */
  readonly serves: CallContext | undefined
  readonly signal: AbortSignal
}

export interface AccountSpecificDoor {
  /** The functions the host's `use('ACCOUNT_0_1')` is given, or null when this integration is not one a site runs for itself. */
  offers: (principal: string) => readonly string[] | null
  call: (call: DoorCall) => Promise<unknown>
}

const denied = (words: string): Error => fail('denied', words)
const record = (value: unknown): Record<string, unknown> | undefined => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
const onlyKeys = (value: Record<string, unknown>, allowed: readonly string[]): boolean => Object.keys(value).every((key) => allowed.includes(key))
const WORD = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,63}$/

/** The site a chain serves: the root of it, never the nearest caller. */
const rootOf = (serves: CallContext): string => serves.onBehalfOf ?? serves.caller

function keyRequestOf (args: readonly unknown[]): { scheme: string, path: string } {
  const request = args.length === 2 ? record(args[1]) : undefined
  if (request === undefined || !onlyKeys(request, ['scheme', 'path'])) throw fail('invalid', 'a key request is a scheme and a path')
  const { scheme, path } = request
  if (typeof scheme !== 'string' || !WORD.test(scheme) || typeof path !== 'string' || parsePath(path) === null || path === 'm') throw fail('invalid', 'a key request is a scheme and a path')
  return { scheme, path }
}

function signRequestOf (args: readonly unknown[]): SignRequest {
  const request = args.length === 2 ? record(args[1]) : undefined
  if (request === undefined || !onlyKeys(request, ['scheme', 'path', 'payloadType', 'payload', 'context'])) throw fail('invalid', 'a sign request is a scheme, a path, a payload type and its payload')
  const { scheme, path, payloadType, payload } = request
  if (typeof scheme !== 'string' || !WORD.test(scheme) || typeof path !== 'string' || parsePath(path) === null || path === 'm' || typeof payloadType !== 'string' || !WORD.test(payloadType)) throw fail('invalid', 'a sign request is a scheme, a path, a payload type and its payload')
  if (!(payload instanceof Uint8Array) || payload.length === 0 || payload.length > MAX_SIGN_PAYLOAD_BYTES) throw fail('invalid', 'the payload is not bytes within the size a signature may cover')
  const asked = request['context'] === undefined ? {} : record(request['context'])
  if (asked === undefined || !onlyKeys(asked, ['chain', 'network']) || Object.values(asked).some((word) => typeof word !== 'string' || !WORD.test(word))) throw fail('invalid', 'the context is a chain and a network')
  const context = { ...(asked['chain'] === undefined ? {} : { chain: asked['chain'] as string }), ...(asked['network'] === undefined ? {} : { network: asked['network'] as string }) }
  return { scheme, path, payloadType, payload: payload.slice(), context }
}

export function createAccountSpecificDoor (deps: AccountSpecificDoorDeps): AccountSpecificDoor {
  const { grants } = deps
  /** The question, or the notice, being answered for a (principal, origin): a second use joins it. */
  const asking = new Map<string, Promise<AccountSpecificGrant>>()
  const signing = new Map<string, number>()

  async function question (principal: string, live: RunningOnTheFly, serves: CallContext, signal: AbortSignal): Promise<AccountSpecificGrant> {
    const accounts = await deps.accounts()
    if (accounts.length === 0) {
      // Never silence: a window with no Account answers the first use with the notice, and only the person closing it ends the wait.
      try {
        await deps.notice(live.origin, serves, signal)
      } finally {
        if (!signal.aborted) grants.decline(principal, live.origin)
      }
      throw denied('there is no account to use here')
    }
    const options = accounts.map((account, index): AccountOption => ({ id: `a${String(index)}`, label: account.label, where: account.where }))
    const answer = await deps.ask({ origin: live.origin, code: live.code, accounts: options, serves, signal })
    if (answer.decision === 'not-now') {
      grants.decline(principal, live.origin)
      throw denied('the person did not allow it')
    }
    const picked = accounts[options.findIndex((option) => option.id === answer.account)]
    // The site may have declared the integration differently, or its last page may have closed, while the person read the question.
    const still = deps.facts(principal)
    if (picked === undefined || still === undefined || still.origin !== live.origin || still.declarationHash !== live.declarationHash) throw fail('unavailable', 'the integration is not running now')
    const under = await deps.loadedUnder(live.origin, serves.sender)
    const stored = { principal, origin: live.origin, declarationHash: live.declarationHash, account: { entryId: picked.entryId, accountId: picked.accountId, label: picked.label }, duration: answer.decision, ...(under === undefined ? {} : { givenUnder: under }) } as const
    if (!grants.grant(stored)) throw fail('unavailable', 'the answer could not be kept')
    return stored
  }

  /** What the person said to being asked again about a grant they hold: it stands, or it is taken back and the visit is declined as a refusal of the first question is. */
  async function confirmed (held: AccountSpecificGrant, principal: string, live: RunningOnTheFly, serves: CallContext, signal: AbortSignal): Promise<AccountSpecificGrant> {
    if (deps.confirmUse === undefined) return held
    const stands = await deps.confirmUse(live.origin, principal, serves, signal)
    // Another call's answer may have taken it back while this one waited its turn.
    const now = grants.get(principal, live.origin, live.declarationHash)
    if (stands && now !== undefined) return now
    grants.decline(principal, live.origin)
    throw denied('the person did not allow it')
  }

  async function grantFor (principal: string, live: RunningOnTheFly, serves: CallContext, signal: AbortSignal): Promise<AccountSpecificGrant> {
    const held = grants.get(principal, live.origin, live.declarationHash)
    if (held !== undefined) return await confirmed(held, principal, live, serves, signal)
    if (grants.declined(principal, live.origin)) throw denied('the person did not allow it')
    const key = `${principal}\n${live.origin}`
    let turn = asking.get(key)
    if (turn === undefined) {
      turn = question(principal, live, serves, signal)
      asking.set(key, turn)
      const done = turn
      // A rejection is the callers' to see; this only frees the place.
      done.then(() => undefined, () => undefined).then(() => { if (asking.get(key) === done) asking.delete(key) }).catch((error: unknown) => { console.error('[account-specific] could not free the place of a question:', error) })
    }
    return await turn
  }

  async function call (request: DoorCall): Promise<unknown> {
    const { principal, fn, serves, signal } = request
    if (!DOOR_FUNCTIONS.includes(fn)) throw fail('invalid', 'not a function of this code')
    const live = deps.facts(principal)
    if (live === undefined) throw denied('this integration is not one a site runs for itself')
    if (serves === undefined || rootOf(serves) !== live.origin) throw denied('this integration answers its own site\'s calls only')
    const key = fn === 'accountGetKey' ? keyRequestOf(request.args) : undefined
    const sign = fn === 'accountOperate' ? signRequestOf(request.args) : undefined
    if (sign !== undefined) {
      const refusal = siteCoinRequestRefusal(sign)
      if (refusal !== undefined) {
        deps.strike(principal, refusal)
        throw denied(refusal)
      }
    }
    const grant = await grantFor(principal, live, serves, signal)
    const account = (await deps.accounts()).find((candidate) => candidate.entryId === grant.account.entryId && candidate.accountId === grant.account.accountId)
    if (account === undefined) throw fail('unavailable', 'the account is not here now')
    let full = false
    const pins = deps.sitePins?.(principal, account.entryId)
    const sitePins: SitePins | undefined = pins === undefined ? undefined : { get: pins.get, put: (name, bytes) => { const kept = pins.put(name, bytes); full ||= !kept; return kept } }
    if (key !== undefined) {
      const answer = await account.provider.accountGetKey(account.accountId, key, { signal, ...(sitePins === undefined ? {} : { sitePins }) })
      if (full) throw fail('limit', 'this site has read as many keys of the account as it may')
      return answer
    }
    if (sign === undefined) throw fail('invalid', 'not a function of this code')
    const waiting = signing.get(principal) ?? 0
    if (waiting >= MAX_SIGNS_IN_FLIGHT) throw fail('limit', 'too many signatures wait for an answer')
    signing.set(principal, waiting + 1)
    try {
      const signature = await deps.sign({ principal, origin: live.origin, code: live.code, account, request: sign, serves, signal, ...(sitePins === undefined ? {} : { sitePins }) })
      return { ok: true, signature }
    } finally {
      const left = (signing.get(principal) ?? 1) - 1
      if (left <= 0) signing.delete(principal)
      else signing.set(principal, left)
    }
  }

  return {
    offers: (principal) => deps.facts(principal) === undefined ? null : DOOR_FUNCTIONS,
    call
  }
}
