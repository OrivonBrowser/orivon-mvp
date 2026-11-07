// `window.ethereum`, answered as the page's own code calls. `src/wallet/compat/eip1193.ts` says what a request asks for; this carries it
// out through `CompatTools`, so a grant, a decline, a deadline and a confirm sheet are the ones `orivon.use` has, for the origin the
// transport read from the sending frame. It holds no key, no account and no grant of its own, and never calls as an internal party.
import { isOrivonErrorLike } from '../../broker/errors.js'
import type { CompatTools, CompatHandler, CompatWaiter } from '../../broker/transport/control-ctx.js'
import type { CompatReply } from '../../broker/transport/compat-validation.js'
import {
  ProviderRpcError, errorOfOrivon, hexOfBytes, internalError, isAddress, permissionsOf, planRequest, readResult, sameAddress, unauthorized, userRejected
} from '../../wallet/compat/eip1193.js'
import type { EthereumPlan } from '../../wallet/compat/eip1193.js'
import type { CompatEvents } from './compat-events.js'
import { isProviderCrash, isUnreadableAnswer } from '../standards/standard-router.js'
import { siteNonces } from './site-nonces.js'
import type { SendOutcome, SiteNonces } from './site-nonces.js'
import type { WalletNotice, WalletUnavailable } from './wallet-notice.js'

const ACCOUNTS = 'ETH_0_1'
const NETWORK = 'ETH_NET_0_1'
/** The code a connect asked reads under: a read is made as exactly this code, because the ledger keeps rows by the code as it was asked. */
const READS = 'ETH_NET_0_1_READONLY'
/** What a connect gives: the addresses, and the network reads only. A broadcast is asked at the call that sends. */
const CONNECT: readonly Row[] = [[ACCOUNTS, 'addresses'], [READS, 'read']]
const SIGN: readonly Row[] = [[ACCOUNTS, 'sign']]
const SEND: readonly Row[] = [[ACCOUNTS, 'sign'], [NETWORK, 'broadcast']]
/** Every row this shim asks for, so a revoke leaves nothing behind. */
const ALL: readonly Row[] = [...CONNECT, ...SEND]
/** What a connect asks, as the codes and groups of its one question: a notice in its place is answered and remembered as that question would be. */
const CONNECT_CODES = [...new Set(CONNECT.map(([code]) => code))]
const CONNECT_GROUPS = [...new Set(CONNECT.map(([, group]) => group))]

type Row = readonly [code: string, group: string]

export interface EthereumCompatDeps {
  /** Whether an Account answers for `ETH_0_1` in this window now (`useRouter.hasProvider`). */
  readonly provided: (origin: string) => boolean
  /** Why none does, from the window's runtime and the wallet's own state; asked only when `provided` is false. */
  readonly whyUnavailable: () => WalletUnavailable
  readonly notice: WalletNotice
  /** The origin took its connection back: the wallet keeps the mark that stops a Level 4 site connecting itself again until the person allows it. */
  readonly disconnected?: ((origin: string) => void) | undefined
  /** Told what each answer of accounts gave a page, so a later change is measured against it (`./compat-events.ts`). */
  readonly events?: Pick<CompatEvents, 'told'> | undefined
  /** Told how each send ended, so the nonce of a transaction the network did not take goes back. The door the payments provide when left out. */
  readonly nonces?: Pick<SiteNonces, 'sent'> | undefined
}

export interface EthereumEventsDeps {
  readonly events: Pick<CompatEvents, 'poll'>
  /** Whether an Account answers for `ETH_0_1` in this window now. */
  readonly provided: (origin: string) => boolean
}

const failure = (error: unknown): CompatReply => {
  if (error instanceof ProviderRpcError) return { ok: false, code: error.code, message: error.message, ...(error.data === undefined ? {} : { data: error.data }) }
  if (isOrivonErrorLike(error)) {
    const mapped = errorOfOrivon(error.code)
    return { ok: false, code: mapped.code, message: mapped.message }
  }
  console.error('[wallet] an Ethereum request failed:', error)
  const mapped = internalError()
  return { ok: false, code: mapped.code, message: mapped.message }
}

/**
 * Codes of a send that the network certainly did not take. A timeout or a closed call may have been taken, and so may a send that ended `denied` or `revoked`: the grant
 * is withdrawn while the call runs (a Disconnect), after the router handed the bytes on, and `needs` has already checked it before anything was signed.
 */
const NOT_TAKEN: ReadonlySet<string> = new Set(['invalid', 'unavailable', 'limit'])

/** An answer the router could not read and a provider that crashed wear a code of a refusal, but the bytes may be in a pool: only a refusal a provider chose to raise says they are not. */
const outcomeOf = (error: unknown): SendOutcome =>
  isOrivonErrorLike(error) && NOT_TAKEN.has(error.code) && !isUnreadableAnswer(error) && !isProviderCrash(error) ? 'not-sent' : 'unknown'

const heldAll = (tools: CompatTools, rows: readonly Row[]): boolean => rows.every(([code, group]) => tools.holds(code, group))

/** Whether the origin holds a connection now, read from the ledger on every call and never remembered: it gates the accounts, the reads and the events alike. */
const isConnected = (tools: CompatTools): boolean => tools.holds(ACCOUNTS, 'addresses')

async function addressesOf (tools: CompatTools): Promise<readonly string[]> {
  const list = await tools.call(ACCOUNTS, 'getAddresses', [])
  return Array.isArray(list) ? list.filter(isAddress) : []
}

/** Accounts the origin already holds; none when it is not connected. It never starts a connect. */
async function given (tools: CompatTools): Promise<readonly string[]> {
  if (!isConnected(tools)) return []
  try {
    return await addressesOf(tools)
  } catch (error) {
    if (isOrivonErrorLike(error) && (error.code === 'denied' || error.code === 'revoked')) return []
    throw error
  }
}

const MAX_LOG_SPAN = 1024

/** Whether the numeric `fromBlock` and `toBlock` of a log filter span more blocks than the module allows; a tag or a missing bound is not counted. */
function spansTooMany (args: readonly unknown[]): boolean {
  const filter = args[0]
  if (typeof filter !== 'object' || filter === null) return false
  const { fromBlock, toBlock } = filter as { fromBlock?: unknown, toBlock?: unknown }
  const number = (value: unknown): number | undefined => typeof value === 'number' ? value : typeof value === 'bigint' ? Number(value) : typeof value === 'string' && /^0x[0-9a-f]+$/i.test(value) ? Number.parseInt(value, 16) : undefined
  const from = number(fromBlock)
  const to = number(toBlock)
  return from !== undefined && to !== undefined && to - from + 1 > MAX_LOG_SPAN
}

/** A refusal of a read: the connection was taken back under it (4100), or the log range is over the module's limit. */
function readFailure (error: unknown, plan: Extract<EthereumPlan, { kind: 'read' }>): unknown {
  if (!isOrivonErrorLike(error)) return error
  if (error.code === 'denied' || error.code === 'revoked') return unauthorized()
  if (error.code === 'limit' && plan.fn === 'getLogs' && spansTooMany(plan.args)) return new ProviderRpcError(-32005, 'Limit exceeded: a log query may span at most 1024 blocks.')
  if (error.code === 'limit') return errorOfOrivon('limit')
  return error
}

export function createEthereumCompat (deps: EthereumCompatDeps): CompatHandler {
  // A tab that asks to connect while its own connect is open joins it, and is answered when it is, so a page cannot read from the
  // timing or the count of its requests whether a notice or a question is on screen.
  const connecting = new Map<unknown, Map<string, Promise<readonly string[]>>>()

  /** Asks for the rows not held yet, in one question, and refuses unless every one is held afterwards. */
  async function needs (tools: CompatTools, rows: readonly Row[]): Promise<void> {
    const missing = rows.filter(([code, group]) => !tools.holds(code, group))
    if (missing.length === 0) return
    await tools.ask([...new Set(missing.map(([code]) => code))], [...new Set(missing.map(([, group]) => group))])
    if (tools.abandoned.aborted || !heldAll(tools, rows)) throw userRejected()
  }

  /** Answers a page with the accounts it was given, and records that they are what it was last told. */
  async function accountsTold (origin: string, tools: CompatTools): Promise<readonly string[]> {
    const accounts = await given(tools)
    if (tools.caller.id !== undefined && tools.caller.stillOn(origin)) deps.events?.told(tools.caller.id, origin, accounts)
    return accounts
  }

  async function connect (origin: string, tools: CompatTools): Promise<readonly string[]> {
    if (!deps.provided(origin)) {
      // The notice takes the place a question would, and ends and is remembered as the question's Not now would be, so a page cannot
      // tell this window from one with a wallet by what a repeat does or by how long the first call waits.
      if (tools.declined(CONNECT_CODES, CONNECT_GROUPS)) throw userRejected()
      const release = tools.holdQuestion()
      const ends = tools.noticeSignal()
      try {
        await deps.notice(deps.whyUnavailable(), origin, tools.caller, ends)
      } finally {
        release()
      }
      if (!ends.aborted) tools.decline(CONNECT_CODES, CONNECT_GROUPS)
      throw userRejected()
    }
    await needs(tools, CONNECT)
    const addresses = await addressesOf(tools)
    if (addresses.length === 0) throw userRejected()
    return addresses
  }

  function joinedConnect (origin: string, tools: CompatTools): Promise<readonly string[]> {
    const tab = tools.caller.id
    if (tab === undefined) return connect(origin, tools)
    const byOrigin = connecting.get(tab) ?? new Map<string, Promise<readonly string[]>>()
    connecting.set(tab, byOrigin)
    const open = byOrigin.get(origin)
    if (open !== undefined) return open
    const started = connect(origin, tools)
    byOrigin.set(origin, started)
    const done = (): void => {
      byOrigin.delete(origin)
      if (byOrigin.size === 0 && connecting.get(tab) === byOrigin) connecting.delete(tab)
    }
    started.then(done, done)
    return started
  }

  /** The address the origin was given that the page named, else the one it holds: never an address only the page knows. */
  async function addressFor (tools: CompatTools, claimed: string | undefined): Promise<string> {
    const held = await given(tools)
    const found = claimed === undefined ? held[0] : held.find((address) => sameAddress(address, claimed))
    if (found === undefined) throw unauthorized()
    return found
  }

  async function signed (tools: CompatTools, fn: string, args: readonly unknown[]): Promise<Uint8Array> {
    const bytes = await tools.call(ACCOUNTS, fn, args)
    if (!(bytes instanceof Uint8Array)) throw userRejected()
    return bytes
  }

  /** Sends the signed bytes once and tells the nonces how it ended. */
  async function broadcast (tools: CompatTools, from: string, raw: Uint8Array): Promise<string> {
    const nonces = deps.nonces ?? siteNonces
    let hash: unknown
    try {
      hash = await tools.call(NETWORK, 'sendRawTransaction', [raw])
    } catch (error) {
      nonces.sent(from, raw, outcomeOf(error))
      throw error
    }
    if (typeof hash !== 'string') {
      nonces.sent(from, raw, 'unknown')
      throw internalError()
    }
    nonces.sent(from, raw, 'sent')
    return hash
  }

  async function carryOut (plan: EthereumPlan, origin: string, tools: CompatTools): Promise<unknown> {
    switch (plan.kind) {
      case 'value': return plan.value
      case 'accounts': return [...await accountsTold(origin, tools)]
      case 'permissions': return permissionsOf(origin, await accountsTold(origin, tools))
      case 'connect': {
        const addresses = await joinedConnect(origin, tools)
        if (tools.caller.id !== undefined && tools.caller.stillOn(origin)) deps.events?.told(tools.caller.id, origin, addresses)
        return plan.answer === 'accounts' ? [...addresses] : permissionsOf(origin, addresses)
      }
      case 'read': {
        // Both rows the connect asked for, and neither asked again here: a read never starts a question.
        if (!isConnected(tools) || !tools.holds(READS, 'read')) throw unauthorized()
        try {
          return readResult(plan.shape, await tools.call(READS, plan.fn, plan.args))
        } catch (error) {
          throw readFailure(error, plan)
        }
      }
      case 'revoke': {
        const took = ALL.map(([code, group]) => tools.revoke(code, group)).some(Boolean)
        // An origin that held nothing leaves no mark: a page with no grant cannot make the wallet write state.
        if (took) deps.disconnected?.(origin)
        return null
      }
      case 'sign-message': {
        await addressFor(tools, plan.address)
        await needs(tools, SIGN)
        return hexOfBytes(await signed(tools, 'signMessage', [plan.message]))
      }
      case 'sign-typed': {
        await addressFor(tools, plan.address)
        await needs(tools, SIGN)
        return hexOfBytes(await signed(tools, 'signTypedData', [plan.typedData]))
      }
      case 'send': {
        const from = await addressFor(tools, plan.from)
        await needs(tools, SEND)
        const raw = await signed(tools, 'signTransaction', [{ ...plan.transaction, from }])
        // The page may have given up, or left, while the sheet was open: its retry would be a second transaction, so nothing is sent once its hash cannot reach it.
        if (tools.abandoned.aborted || !tools.caller.stillOn(origin)) {
          (deps.nonces ?? siteNonces).sent(from, raw, 'not-sent')
          throw userRejected()
        }
        return await broadcast(tools, from, raw)
      }
    }
  }

  return async (origin, request, tools) => {
    try {
      return { ok: true, result: await carryOut(planRequest(request), origin, tools) }
    } catch (error) {
      return failure(error)
    }
  }
}

/**
 * `compat.awaitEvent`: one wait for the events a page's listeners are owed. The accounts it compares are read now, as the page's own
 * `getAddresses` under the live connection, so they are never another origin's and never a copy kept from earlier.
 */
export function createEthereumEvents (deps: EthereumEventsDeps): CompatWaiter {
  return async (origin, wait, tools) => {
    const tab = tools.caller.id
    if (tab === undefined) return null
    const owed = await deps.events.poll({
      tab,
      frame: wait.frame,
      origin,
      abandoned: tools.abandoned,
      // Without an Account the rows may still be held and a read of the addresses would only fail: the origin then has none to show.
      seen: async () => {
        const provided = deps.provided(origin)
        return { accounts: provided ? await given(tools) : [], provided }
      }
    })
    return owed === null ? null : owed.map((event) => ({ name: event.name, value: event.value }))
  }
}
