// `page` of the Ethereum Crypto for the door `ethereum`: what a request of `window.ethereum` asks (`./eip1193.ts`) carried out as steps the browser does as the page's own calls, so a
// grant, a decline and a confirmation sheet are the ones `orivon.use` has for the page's site. It holds no key, no account and no grant of its own; the chain the page is told is read
// by the Crypto itself (`./chain.ts`). What the page was last told (its accounts and its chain) is the `state` of the steps that end a request, which the browser hands back to `watch`.
import type { IntegrationCallContext, OrivonUse } from '../../../../contracts/index.js'
import { NOT_YET_WORDS, pageInvalidWords, pageLimitWords } from '../../../../main/standards/page-words.js'
import type { PlainValue } from '../../../../wallet/crypto.js'
import { encodePlain } from '../../../../wallet/plain-wire.js'
import { ETH_CODE } from '../../../coin-lib/eth/eth-code.js'
import { MAX_PAGE_TEXT, PageFailure, isStepFailed, runPage } from '../../integration/page-steps.js'
import type { Ending, PageError, PageRequest, PageStart, PageStep, Row, Steps } from '../../integration/page-steps.js'
import { createChain, readHead } from './chain.js'
import {
  MAINNET, ProviderRpcError, asksChain, batchNotPrepared, chainIdHex, duplicateCallsId, errorOfOrivon, hexOfBytes, internalError, invalidParams, isAddress, permissionsOf, planRequest, sameAccounts, sameAddress, transactionRejected, unauthorized, unknownCallsId, unsupportedMethod, userRejected
} from './eip1193.js'
import type { EthereumPlan } from './eip1193.js'
import { createFilters } from './filters.js'
import { createSentTransactions, pendingTransaction } from './pending.js'
import { keccak256, recoverMessageAddress } from 'viem'
import { matchingLogs, readResult } from './eip1193-reads.js'
import { callsIdOf, callsStatusOf, includedSteps, seriesIdOf } from './eip5792.js'
import { createSubscriptions } from './subscriptions.js'
import type { Read } from './subscriptions.js'

const ACCOUNTS = ETH_CODE
const NETWORK = 'ETH_NET_0_1'
/** The code a connect asked reads under: a read is made as exactly this code, because the ledger keeps rows by the code as it was asked. */
const READS = 'ETH_NET_0_1_READONLY'
/** What a connect gives: the addresses, and the network reads only. A broadcast is asked at the call that sends. */
const CONNECT: readonly Row[] = [[ACCOUNTS, 'addresses'], [READS, 'read']]
const SIGN: readonly Row[] = [[ACCOUNTS, 'sign']]
const SEND: readonly Row[] = [[ACCOUNTS, 'sign'], [NETWORK, 'broadcast']]
/** What a transaction signed elsewhere asks at the call that sends it: the key of the site signs nothing. */
const SEND_SIGNED: readonly Row[] = [[NETWORK, 'broadcast']]
/** What a batch of calls (`wallet_sendCalls`) asks at the call that sends it: the browser signs and sends the series itself, so no row of the network is asked. */
const SERIES: readonly Row[] = [[ACCOUNTS, 'series']]
/** Every row this door asks for, so a revoke leaves nothing behind. */
const ALL: readonly Row[] = [...CONNECT, ...SEND, ...SERIES]
/** Batches a site may name with an id of its own at one time: more than the browser keeps records for, so a forgotten one is dropped and the list stays small. */
const MAX_NAMED = 64
const MAX_LOG_SPAN = 1024

const DISCONNECTED = { code: 4900, message: 'The provider is disconnected.' }

export const ETH_DOOR_NAME = 'ethereum'

export interface EthPageDeps {
  /** The chain the person's reads answer to `chainId`; rejects `unavailable` while none has. A test hands its own. */
  /** `unreachable` says the reads have failed for some time, though the chain last read is still answered. */
  readonly chain?: ((use: OrivonUse) => Promise<number>) & { readonly unreachable?: () => boolean }
}

const toError = (error: ProviderRpcError): PageError => ({ code: error.code, message: error.message, ...(error.data === undefined ? {} : { data: error.data }) })

function refusal (error: unknown): PageError {
  if (error instanceof ProviderRpcError) return toError(error)
  if (isStepFailed(error)) return toError(errorOfOrivon(error.code))
  console.error('[wallet] an Ethereum request failed:', error)
  return toError(internalError())
}

const isRefused = (error: unknown): boolean => isStepFailed(error) && (error.code === 'denied' || error.code === 'revoked')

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

/** Whether the node said the transaction a read names is in no block it has checked yet: for a node that is one it has not seen, which a page that waits for it reads again. */
function isNotYet (error: unknown, plan: Extract<EthereumPlan, { kind: 'read' }>): boolean {
  return (plan.fn === 'getTransactionReceipt' || plan.fn === 'getTransaction') && isStepFailed(error) && error.code === 'unavailable' && error.message === NOT_YET_WORDS
}

const isWholeBlock = (plan: Extract<EthereumPlan, { kind: 'read' }>): boolean => plan.fn === 'getBlock' && plan.args.length > 1

/** A block with its transactions whole may be more than one answer carries: it is refused whole, never cut. */
const tooLarge = (): ProviderRpcError => new ProviderRpcError(-32005, 'Limit exceeded: a block with its transactions in full may be larger than one answer carries. Ask for the block with transaction hashes.')

/** A refusal of a read: the connection was taken back under it (4100), or a log query is over what can be answered, which the page narrows (-32005, with the words that say so). */
function readFailure (error: unknown, plan: Extract<EthereumPlan, { kind: 'read' }>): unknown {
  if (!isStepFailed(error)) return error
  if (isRefused(error)) return unauthorized()
  if (error.code === 'limit' && plan.fn === 'getLogs') {
    const words = pageLimitWords(error)
    if (words !== undefined) return new ProviderRpcError(-32005, `Limit exceeded: ${words}`)
    if (spansTooMany(plan.args)) return new ProviderRpcError(-32005, 'Limit exceeded: a log query may span at most 1024 blocks.')
  }
  if (error.code === 'limit') return isWholeBlock(plan) ? tooLarge() : errorOfOrivon('limit')
  return error
}

const isConnected = (steps: Steps): boolean => steps.holds(ACCOUNTS, 'addresses')

async function addressesOf (steps: Steps): Promise<readonly string[]> {
  const list = await steps.call(ACCOUNTS, 'getAddresses', [])
  return Array.isArray(list) ? list.filter(isAddress) : []
}

/** Accounts the page's site already holds; none when it is not connected. It never starts a connect. */
async function given (steps: Steps): Promise<readonly string[]> {
  if (!isConnected(steps)) return []
  try {
    return await addressesOf(steps)
  } catch (error) {
    if (isRefused(error)) return []
    throw error
  }
}

/** Asks for the rows not held yet, in one question, and refuses unless every one is held afterwards. */
async function needs (steps: Steps, rows: readonly Row[]): Promise<void> {
  const missing = rows.filter(([code, group]) => !steps.holds(code, group))
  if (missing.length === 0) return
  await steps.ask(missing)
  if (!rows.every(([code, group]) => steps.holds(code, group))) throw userRejected()
}

/** The address the site was given that the page named, else the one it holds: never an address only the page knows. */
async function addressFor (steps: Steps, claimed: string | undefined): Promise<string> {
  const held = await given(steps)
  const found = claimed === undefined ? held[0] : held.find((address) => sameAddress(address, claimed))
  if (found === undefined) throw unauthorized()
  return found
}

async function signed (steps: Steps, fn: string, args: readonly unknown[]): Promise<Uint8Array> {
  const bytes = await steps.call(ACCOUNTS, fn, args)
  if (!(bytes instanceof Uint8Array)) throw userRejected()
  return bytes
}

/** Sends the signed bytes. A refusal of the network is the page's -32003 with the words that say why: the transaction was well formed, which -32602 says it was not. */
async function broadcast (steps: Steps, raw: Uint8Array): Promise<string> {
  let hash: unknown
  try {
    hash = await steps.call(NETWORK, 'sendRawTransaction', [raw])
  } catch (error) {
    throw isStepFailed(error) && error.code === 'invalid' ? transactionRejected(pageInvalidWords(error)) : error
  }
  if (typeof hash !== 'string') throw internalError()
  return hash
}

/** The arguments of `request({ method, params })` as the page's own call gave them. */
function requestOf (args: readonly PlainValue[]): { method: string, params?: unknown } {
  const [first] = args
  if (typeof first !== 'object' || first === null || Array.isArray(first) || first instanceof Uint8Array) throw invalidParams('Expected a single, non-array, object argument.')
  const { method, params } = first as { method?: unknown, params?: unknown }
  if (typeof method !== 'string' || method.length === 0 || method.length > 64) throw invalidParams("'args.method' must be a non-empty string.")
  if (params !== undefined && (typeof params !== 'object' || params === null)) throw invalidParams("'args.params' must be an object or array if provided.")
  return params === undefined ? { method } : { method, params }
}

export function createEthPage (deps: EthPageDeps = {}): (context: IntegrationCallContext, coin: unknown, door: unknown, event: unknown, state: unknown) => Promise<PageStep> {
  const chainRead = deps.chain ?? createChain()
  // The ids a site chose for its batches, by site: each stands for the id the browser gave the series. A site is told only of what it asked for, and a series is read back through
  // `seriesStatus`, which answers its owner alone, so an id of another site names nothing here. Held by this host for as long as it runs.
  const named = new Map<string, Map<string, string>>()
  const filtering = createFilters()
  const sent = createSentTransactions()
  const subscriptions = createSubscriptions()

  function run (context: IntegrationCallContext): (steps: Steps, start: PageStart) => Promise<Ending> {
    const chainOf = async (steps: Steps): Promise<number> => {
      const chain = await steps.read(async () => await chainRead(context.use))
      if (typeof chain !== 'number') throw internalError()
      return chain
    }

    const connect = async (steps: Steps): Promise<readonly string[]> => {
      await needs(steps, CONNECT)
      const addresses = await addressesOf(steps)
      if (addresses.length === 0) throw userRejected()
      return addresses
    }

    async function reading (steps: Steps, plan: Extract<EthereumPlan, { kind: 'read' }>): Promise<unknown> {
      mayRead(steps)
      return await readUnderGrants(steps, plan)
    }

    /** The read itself. The browser refuses it to a page that lacks the grant; a wait is told of no grants, so it cannot be asked first whether the page holds them. */
    async function readUnderGrants (steps: Steps, plan: Extract<EthereumPlan, { kind: 'read' }>): Promise<unknown> {
      // A transaction object that names a chain is held against the wallet's only now: a page that holds no connection makes the node no read.
      if (plan.chainId !== undefined && plan.chainId !== await chainOf(steps)) throw invalidParams('chainId is not the chain of this provider.')
      try {
        const answered = await steps.call(READS, plan.fn, plan.args)
        const result = readResult(plan.shape, plan.fn === 'getLogs' ? matchingLogs(plan.args[0], answered) : answered)
        // Its hexadecimal form is longer than the module's, so one that reached here may still be more than the answer carries.
        if (isWholeBlock(plan) && encodePlain(result, MAX_PAGE_TEXT) === null) throw tooLarge()
        return result
      } catch (error) {
        if (isNotYet(error, plan)) return readResult(plan.shape, null)
        throw readFailure(error, plan)
      }
    }

    /** Both rows the connect asked for, and neither asked again by a read: a read never starts a question. */
    const mayRead = (steps: Steps): void => {
      if (!isConnected(steps) || !steps.holds(READS, 'read')) throw unauthorized()
    }

    /** The answer to a request for one transaction: the one this door sent and no block holds yet, when the node has none. */
    async function transaction (steps: Steps, origin: string, plan: Extract<EthereumPlan, { kind: 'read' }>): Promise<unknown> {
      const found = await reading(steps, plan)
      if (plan.fn === 'getTransaction') return sent.answer(origin, String(plan.args[0]), found)
      if (plan.fn === 'getTransactionReceipt' && found !== null) sent.mined(origin, String(plan.args[0]))
      return found
    }

    /** `eth_getTransactionByBlockNumberAndIndex` and its by-hash twin: the block's list names the transaction, which is then read by its hash. */
    async function transactionAt (steps: Steps, origin: string, plan: Extract<EthereumPlan, { kind: 'transaction-at' }>): Promise<unknown> {
      const block = await reading(steps, { kind: 'read', fn: 'getBlock', args: [plan.block], shape: 'block' }) as { readonly transactions: readonly string[] } | null
      const hash = block?.transactions[plan.index]
      return hash === undefined ? null : await transaction(steps, origin, { kind: 'read', fn: 'getTransaction', args: [hash], shape: 'transaction' })
    }

    /** Sends signed bytes and keeps what they say, to answer for the transaction until a block holds it. */
    async function send (steps: Steps, origin: string, raw: Uint8Array, from: string | undefined): Promise<string> {
      const hash = await broadcast(steps, raw)
      sent.keep(origin, await pendingTransaction(raw, from))
      return hash
    }

    const seriesOfId = (origin: string, id: string): string | undefined => named.get(origin)?.get(id) ?? seriesIdOf(id)

    /** The record of the series an id names for the site, or 5730: an id that names none, a site that holds no series group, a series another site owns or one forgotten. */
    async function seriesRecord (steps: Steps, origin: string, id: string): Promise<unknown> {
      const series = seriesOfId(origin, id)
      if (series === undefined || !steps.holds(ACCOUNTS, 'series')) throw unknownCallsId()
      let record: unknown
      try {
        record = await steps.call(ACCOUNTS, 'seriesStatus', [series])
      } catch (error) {
        if (isRefused(error)) throw unknownCallsId()
        throw error
      }
      if (record === null || record === undefined) throw unknownCallsId()
      return record
    }

    /** Whether the series an id names is still kept for this site: a chosen id is free again once the browser forgot its series. */
    async function inUse (steps: Steps, origin: string, id: string): Promise<boolean> {
      try {
        await seriesRecord(steps, origin, id)
        return true
      } catch (error) {
        if (error instanceof ProviderRpcError && error.code === unknownCallsId().code) return false
        throw error
      }
    }

    async function sendCalls (steps: Steps, origin: string, plan: Extract<EthereumPlan, { kind: 'send-calls' }>): Promise<unknown> {
      await addressFor(steps, plan.from)
      if (plan.id !== undefined && steps.holds(ACCOUNTS, 'series') && await inUse(steps, origin, plan.id)) throw duplicateCallsId()
      await needs(steps, SERIES)
      const started = await steps.call(ACCOUNTS, 'sendSeries', [plan.series]).catch((error: unknown) => {
        // The shape, chain and address of the request are checked above, so what is left is a batch that cannot be built.
        throw isStepFailed(error) && error.code === 'invalid' ? batchNotPrepared() : error
      })
      const series = typeof started === 'object' && started !== null ? (started as { id?: unknown }).id : undefined
      if (typeof series !== 'string') throw internalError()
      if (plan.id === undefined) return { id: callsIdOf(series) }
      const mine = named.get(origin) ?? new Map<string, string>()
      named.set(origin, mine)
      mine.delete(plan.id)
      mine.set(plan.id, series)
      for (const old of mine.keys()) {
        if (mine.size <= MAX_NAMED) break
        mine.delete(old)
      }
      return { id: plan.id }
    }

    async function callsStatus (steps: Steps, origin: string, id: string): Promise<unknown> {
      const record = await seriesRecord(steps, origin, id)
      // A receipt is what the person's node says of a transaction the record names, read as the site's own `eth_getTransactionReceipt` would be.
      const receipts: unknown[] = []
      for (const { hash } of includedSteps(record)) receipts.push(await reading(steps, { kind: 'read', fn: 'getTransactionReceipt', args: [hash], shape: 'receipt' }))
      return callsStatusOf(id, record, receipts)
    }

    /** A read of the page's own, planned and answered as a request of the page for it is. */
    const readFor = (steps: Steps, chain: number, read: typeof reading): Read => async (method, params) => {
      const plan = planRequest({ method, params }, chain)
      if (plan.kind !== 'read') throw internalError()
      return await read(steps, plan)
    }

    const accountsEnd = async (steps: Steps, value: (accounts: readonly string[]) => unknown, accounts: readonly string[]): Promise<Ending> => ({ do: 'answer', value: value(accounts), told: { accounts: [...accounts] } })

    async function carryOut (steps: Steps, request: PageRequest): Promise<Ending> {
      const asked = requestOf(request.args)
      const { origin } = request
      const chain = asksChain(asked.method) ? await chainOf(steps) : MAINNET
      if (asked.method === 'eth_subscribe' || asked.method === 'eth_unsubscribe') {
        // A site with no connection reads of it what a site that holds nothing is told.
        if (!isConnected(steps)) throw unsupportedMethod()
        const done = asked.method === 'eth_subscribe' ? await subscriptions.start(origin, asked.params, readFor(steps, chain, reading)) : subscriptions.end(origin, asked.params)
        return { do: 'answer', value: done.value, told: done.told }
      }
      const plan = planRequest(asked, chain)
      const answer = (value: unknown): Ending => ({ do: 'answer', value })
      switch (plan.kind) {
        case 'value': return answer(plan.value)
        case 'chain': return { do: 'answer', value: plan.value, told: { chain: plan.chain } }
        case 'accounts': return await accountsEnd(steps, (accounts) => [...accounts], await given(steps))
        case 'permissions': return await accountsEnd(steps, (accounts) => permissionsOf(origin, accounts), await given(steps))
        case 'connect': return await accountsEnd(steps, (accounts) => plan.answer === 'accounts' ? [...accounts] : permissionsOf(origin, accounts), await connect(steps))
        case 'read': return answer(await transaction(steps, origin, plan))
        case 'transaction-at': return answer(await transactionAt(steps, origin, plan))
        case 'coinbase': return answer((await given(steps))[0] ?? null)
        case 'hash':
          mayRead(steps)
          return answer(keccak256(plan.data))
        case 'recover': {
          mayRead(steps)
          const signer = await recoverMessageAddress({ message: { raw: plan.message }, signature: plan.signature }).catch(() => { throw invalidParams('The signature is not of this message.') })
          return answer(signer)
        }
        case 'send-raw': {
          await addressFor(steps, undefined)
          await needs(steps, SEND_SIGNED)
          return answer(await send(steps, origin, plan.raw, undefined))
        }
        case 'filter-new': case 'filter-changes': case 'filter-logs': case 'filter-uninstall':
          return answer(await filtering(steps, origin, plan, async (fn, args, shape) => await reading(steps, { kind: 'read', fn, args, shape }), () => { mayRead(steps) }))
        case 'revoke': await steps.revoke(ALL); return answer(null)
        case 'sign-message': {
          await addressFor(steps, plan.address)
          await needs(steps, SIGN)
          return answer(hexOfBytes(await signed(steps, 'signMessage', [plan.message])))
        }
        case 'sign-typed': {
          await addressFor(steps, plan.address)
          await needs(steps, SIGN)
          return answer(hexOfBytes(await signed(steps, 'signTypedData', [plan.typedData])))
        }
        case 'send': {
          const from = await addressFor(steps, plan.from)
          await needs(steps, SEND)
          const raw = await signed(steps, 'signTransaction', [{ ...plan.transaction, from }])
          return answer(await send(steps, origin, raw, from))
        }
        case 'capabilities':
          await addressFor(steps, plan.address)
          return answer(plan.result)
        case 'send-calls': return answer(await sendCalls(steps, origin, plan))
        case 'calls-status': return answer(await callsStatus(steps, origin, plan.id))
        case 'show-calls':
          // The wallet has no place a page can open to show a batch: the batch is known, or 5730, and the method is named and refused.
          await seriesRecord(steps, origin, plan.id)
          throw unsupportedMethod()
      }
    }

    /**
     * What a page that listens is owed, measured against what it was told: the chain first (`chainChanged`, `networkChanged`), then the accounts, then `disconnect` when the chain can no
     * longer be reached and `connect` when it can again, then what it subscribed to. A chain that cannot be read owes nothing; accounts that cannot be read fail the step, so the browser
     * asks again at the next wait.
     */
    async function watch (steps: Steps, told: PlainValue): Promise<Ending> {
      const before = typeof told === 'object' && told !== null && !Array.isArray(told) && !(told instanceof Uint8Array) ? told as { readonly accounts?: PlainValue, readonly chain?: PlainValue, readonly lost?: PlainValue } : {}
      const events: Array<{ name: string, value: PlainValue }> = []
      let chain = typeof before.chain === 'number' ? before.chain : undefined
      try {
        const now = await chainOf(steps)
        if (chain !== undefined && chain !== now) events.push({ name: 'chainChanged', value: chainIdHex(now) }, { name: 'networkChanged', value: String(now) })
        chain = now
      } catch (error) {
        if (!isStepFailed(error)) throw error
      }
      let accounts: readonly string[] = []
      try {
        accounts = await addressesOf(steps)
      } catch (error) {
        if (!(isStepFailed(error) && error.code === 'unavailable') && !isRefused(error)) throw error
      }
      const held = Array.isArray(before.accounts) ? before.accounts.filter((entry): entry is string => typeof entry === 'string') : undefined
      if (held !== undefined && !sameAccounts(held, accounts)) events.push({ name: 'accountsChanged', value: [...accounts] })
      const lost = chainRead.unreachable?.() === true
      if (lost !== (before.lost === true)) events.push(lost ? { name: 'disconnect', value: { ...DISCONNECTED } } : { name: 'connect', value: { chainId: chainIdHex(chain ?? MAINNET) } })
      // What is subscribed to is read only while the page is connected and the chain is reached, under the same grant as a request for it.
      const subscribed = accounts.length === 0 || lost || chain === undefined ? { events: [], told: {} } : await subscriptions.look(before as Readonly<Record<string, unknown>>, readFor(steps, chain, readUnderGrants))
      return { do: 'events', value: [...events, ...subscribed.events], told: { accounts: [...accounts], ...(chain === undefined ? {} : { chain }), ...(lost || before.lost === true ? { lost } : {}), ...subscribed.told } }
    }

    return async (steps, start) => {
      if (start.kind === 'request') return await carryOut(steps, start)
      if (start.kind === 'watch') return await watch(steps, start.told)
      // One wake for the whole door: the browser compares what this says with what the last tick said and, when it moved, watches the pages again. The head is read only while a site
      // holds a subscription.
      const chain = await chainOf(steps)
      const lost = chainRead.unreachable?.() === true
      const head = subscriptions.any() ? await steps.read(async () => await readHead(context.use).catch(() => null)) : null
      return { do: 'events', value: [], told: { chain, ...(lost ? { lost } : {}), ...(head === null ? {} : { head }) } }
    }
  }

  return async (context, coin, door, event, state) => {
    if (coin !== ETH_CODE || door !== ETH_DOOR_NAME || typeof event !== 'string' || (state !== null && typeof state !== 'string')) return { do: 'fail', error: JSON.stringify(toError(internalError())) }
    return await runPage(event, state, run(context), refusal, toError(internalError()))
  }
}
