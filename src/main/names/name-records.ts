// `setRecord` of NAMES_0_2 for a `.eth` name: the browser reads the name's resolver and whether the person's account may change it, builds the
// resolver's setContenthash in the form that resolver takes (the very call it tried as the account), has the wallet sign it for the person to
// confirm, broadcasts what was signed, and reads the name again once a verified block holds the transaction. It reaches the chain through the
// proven read of the light client for what it needs to judge, and the person's Ethereum codes for the signature and the broadcast: it holds no
// key and asks no server of its own.
import { fail } from '../../broker/errors.js'
import { NAMES_PRINCIPAL } from '../../broker/policy/principal.js'
import type { CallContext } from '../../standards/call-context.js'
import { contenthashAddress, encodeContenthash } from '../../protocols/ens/contenthash-encode.js'
import { ensNameFromHost } from '../../protocols/ens/name.js'
import { failedSaying } from '../standards/failure-words.js'
import { CANNOT_FIND_RESOLVER, CANNOT_JUDGE_RESOLVER, CANNOT_READ_OWNER, CANNOT_READ_RESOLVER, V2_RESOLVER_REFUSES_OWNER, readContenthash, readManagement, type ChainRead } from '../../protocols/ens/manager.js'
import { readSignedTransaction } from '../../wallet/eth/eth-signed.js'
import type { ProvenRead, ProvenReadOptions } from '../standards/builtin-providers/eth-net.js'
import { bytes, hexOf } from '../standards/builtin-providers/eth-values.js'
import { isUnreadableAnswer, type StandardRouter } from '../standards/standard-router.js'
import type { NameChangeBook } from '../wallet/name-change-book.js'
import { sendOutcomeOf, siteNonces } from '../wallet/site-nonces.js'
import type { SendOutcome, SiteNonces } from '../wallet/site-nonces.js'
import { chainReader, readMs } from './chain-reader.js'
import type { NameChangeOutcome, NameJudgementWord } from '../diagnostics/name-change-hook.js'
import type { NameChangeStats } from './name-change-stats.js'

const MAINNET = 1
/** How often it asks for the receipt, and how long before the call's end it stops, so the answer still arrives. */
const POLL_MS = 3_000
const FINISH_MARGIN_MS = 4_000
/** The longest it waits for the transaction to be seen after sending it: a call has no deadline to count to, and the person is told the hash to read it by. */
const SETTLE_MS = 60_000
/** How long the host has to drop the mounts of a name. */
const FORGET_MS = 2_000

/** Whom a `setRecord` call serves and how long it has. */
export interface SetRecordCall {
  /** The principal that called. */
  readonly caller: string
  /** The principal whose request the whole chain serves: the site, or the integration that started it. */
  readonly root: string
  /** The origin whose route the reads follow. */
  readonly origin: string | undefined
  readonly sender: number | undefined
  readonly depth: number
  /** When the call ends; `Infinity` when it has no deadline, as the call of a function that reaches an Account does not. */
  readonly deadlineAt: number
  readonly signal: AbortSignal
}

export interface SetRecordAnswer {
  readonly status: 'sent' | 'seen' | 'declined' | 'not-manager' | 'no-resolver' | 'failed'
  readonly transaction?: string
  readonly value?: string
  readonly previous?: string | null
  readonly block?: number
  readonly proven?: boolean
}

export interface NameRecordsDeps {
  readonly callInternal: StandardRouter['callInternal']
  readonly provenRead: (fn: string, args: readonly unknown[], options: ProvenReadOptions) => Promise<ProvenRead>
  /** Has the verifier host drop every mount of a name, so the next load of it proves the name again. */
  readonly forget: (host: string, deadlineMs: number) => Promise<unknown>
  /** What the wallet is given to show about a change; read at each call, as the wallet starts apart from the resolver. */
  readonly book: () => NameChangeBook | undefined
  /** Where the wallet is told how the send of the bytes it signed ended, so the address is free for the next transaction; the payments' door when none is given. */
  readonly nonces?: Pick<SiteNonces, 'sent'> | undefined
  /** The addresses this browser published for the caller. */
  readonly published: (call: SetRecordCall) => Promise<readonly string[]>
  readonly stats: NameChangeStats
  readonly now: () => number
  /** Resolves after `ms`, or as soon as `signal` aborts. */
  readonly wait: (ms: number, signal: AbortSignal) => Promise<void>
}

export interface NameRecords {
  setRecord: (call: SetRecordCall, name: string, recordType: string, value: string) => Promise<SetRecordAnswer>
}

const UNAVAILABLE = 'no provider can answer this call now'
const unavailable = (): Error => fail('unavailable', UNAVAILABLE)
const invalid = (): Error => fail('invalid', 'the request was refused')

const codeOf = (error: unknown): string | undefined => {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
  return typeof code === 'string' ? code : undefined
}

/** The fixed reason a name was not judged, for the report: the words the person is told, as a word of the closed set. */
const UNJUDGED_REASONS: ReadonlyMap<string, NameJudgementWord<'unjudged'>> = new Map([
  [CANNOT_READ_OWNER, 'owner'], [CANNOT_FIND_RESOLVER, 'resolver-not-found'], [CANNOT_JUDGE_RESOLVER, 'resolver-not-judged'],
  [CANNOT_READ_RESOLVER, 'resolver-not-read'], [V2_RESOLVER_REFUSES_OWNER, 'v2-refuses']
])

/** What the end of the call is counted as, set where the flow leaves and read once it has. */
interface Flow {
  outcome: NameChangeOutcome
  /** The name, once its transaction was sent. */
  sentFor?: string
}

export function createNameRecords (deps: NameRecordsDeps): NameRecords {
  return {
    async setRecord (call, name, recordType, value) {
      const flow: Flow = { outcome: 'stopped' }
      try {
        return await change(deps, call, flow, name, recordType, value)
      } catch (error) {
        if (call.signal.aborted) flow.outcome = 'stopped'
        throw error
      } finally {
        deps.stats.noted(flow.outcome)
      }
    }
  }
}

/** The context the browser's own calls for this one are nested in: the same site, tab, depth and time. */
function servedBy (call: SetRecordCall): CallContext {
  return { caller: call.caller, onBehalfOf: call.root, ...(call.sender === undefined ? {} : { sender: call.sender }), depth: call.depth, deadlineAt: call.deadlineAt }
}

async function change (deps: NameRecordsDeps, call: SetRecordCall, flow: Flow, rawName: string, recordType: string, rawValue: string): Promise<SetRecordAnswer> {
  const encoded = recordType === 'contenthash' ? encodeContenthash(rawValue) : { ok: false as const }
  let name: string
  try {
    name = ensNameFromHost(rawName)
  } catch {
    flow.outcome = 'invalid'
    throw invalid()
  }
  if (!encoded.ok) {
    flow.outcome = 'invalid'
    throw invalid()
  }
  const hash = hexOf(encoded.bytes) as `0x${string}`
  const options = { parent: servedBy(call), signal: call.signal }
  const internal = async (code: string, fn: string, args: readonly unknown[]): Promise<unknown> => await deps.callInternal(NAMES_PRINCIPAL, code, fn, args, options)

  flow.outcome = 'wallet'
  const addresses = await internal('ETH_0_1', 'getAddresses', [])
  const account = Array.isArray(addresses) ? addresses[0] : undefined
  if (typeof account !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(account)) throw unavailable()

  flow.outcome = 'unreachable'
  const reader = (): ChainRead => chainReader({ provenRead: deps.provenRead, now: deps.now, root: call.root, deadlineAt: call.deadlineAt, signal: call.signal })
  const read = reader()
  const managed = await readManagement(read, name, account as `0x${string}`, hash)
  if (managed.kind === 'no-resolver' || managed.kind === 'not-manager') {
    flow.outcome = managed.kind
    return { status: managed.kind }
  }
  if (managed.kind === 'unjudged') {
    flow.outcome = 'unjudged'
    const reason = UNJUDGED_REASONS.get(managed.words)
    if (reason !== undefined) deps.stats.refused(reason)
    throw failedSaying(managed.words)
  }
  deps.stats.judged({ registry: managed.registry, own: managed.entry === name, setter: managed.setter, mirrored: managed.mirrored, ...(managed.otherRecords === undefined ? {} : { otherRecords: managed.otherRecords }) })

  const data = bytes(managed.data)
  const previous = bytes(managed.previous)
  const known = await deps.published(call).catch(() => [])
  const published = known.map((address) => encodeContenthash(address)).flatMap((one) => one.ok ? [one.address] : [])
  flow.outcome = 'wallet'
  const book = deps.book()
  if (book === undefined) throw unavailable()
  const release = book.hold(call.root, managed.resolver, data, { name, resolver: managed.resolver, previous, previousProven: managed.proven, published, ...(managed.otherRecords === undefined ? {} : { otherRecords: managed.otherRecords }) })
  let signed: unknown
  try {
    signed = await internal('ETH_0_1', 'signTransaction', [{ from: account, to: managed.resolver, data, chainId: MAINNET }])
  } catch (error) {
    const code = codeOf(error)
    if (code === 'denied') {
      flow.outcome = 'declined'
      return { status: 'declined' }
    }
    if (code === 'closed' || code === 'timeout') flow.outcome = 'stopped'
    throw error
  } finally {
    release()
  }
  const told = (outcome: SendOutcome): void => {
    if (signed instanceof Uint8Array) (deps.nonces ?? siteNonces).sent(account, signed, outcome)
  }
  const sentTransaction = signed instanceof Uint8Array ? readSignedTransaction(signed) : null
  if (sentTransaction === null || sentTransaction.chainId !== MAINNET || sentTransaction.to !== managed.resolver || sentTransaction.value !== 0n || hexOf(sentTransaction.data) !== managed.data) {
    told('not-sent')
    throw unavailable()
  }

  flow.outcome = 'unreachable'
  let outcome: SendOutcome = 'sent'
  try {
    await internal('ETH_NET_0_1', 'sendRawTransaction', [signed])
  } catch (error) {
    outcome = sendOutcomeOf(error)
    // A send that timed out, or whose answer could not be read, may have reached the network: the transaction is named, and the caller reads it by its hash.
    if (!(codeOf(error) === 'timeout' || codeOf(error) === 'closed' || isUnreadableAnswer(error))) {
      told(outcome)
      throw unavailable()
    }
  }
  told(outcome)
  flow.outcome = 'sent'
  flow.sentFor = name
  await forgotten(deps, name)

  const previousAddress = contenthashAddress(previous)
  const sentAs = { transaction: sentTransaction.txid, value: encoded.address, previous: previousAddress }
  const result = await settled(deps, call, reader, { name, hash, txid: sentTransaction.txid })
  if (result.status === 'seen') {
    flow.outcome = 'seen'
    await forgotten(deps, name)
    return { status: 'seen', ...sentAs, block: result.block, proven: result.proven }
  }
  if (result.status === 'failed') flow.outcome = 'failed'
  return { status: result.status, ...sentAs }
}

async function forgotten (deps: NameRecordsDeps, name: string): Promise<void> {
  await deps.forget(name, FORGET_MS).catch(() => undefined)
}

type Settled = { readonly status: 'sent' | 'failed' } | { readonly status: 'seen', readonly block: number, readonly proven: boolean }

/**
 * Waits for the transaction to be in a block the light client verified, as long as the call has time for and `SETTLE_MS` at most, and then reads the name
 * again at a block that holds it. A transaction that cannot be seen in time stays `sent`.
 */
async function settled (deps: NameRecordsDeps, call: SetRecordCall, reader: () => ChainRead, sent: { readonly name: string, readonly hash: string, readonly txid: string }): Promise<Settled> {
  const stopAt = Math.min(call.deadlineAt - FINISH_MARGIN_MS, deps.now() + SETTLE_MS)
  for (;;) {
    const left = stopAt - deps.now()
    if (left <= 0 || call.signal.aborted) return { status: 'sent' }
    await deps.wait(Math.min(POLL_MS, left), call.signal)
    if (call.signal.aborted || deps.now() >= stopAt) return { status: 'sent' }
    const receipt = await deps.provenRead('getTransactionReceipt', [sent.txid], { caller: NAMES_PRINCIPAL, onBehalfOf: call.root, signal: call.signal, deadlineMs: readMs(call.deadlineAt, deps.now()) }).catch(() => null)
    const found = receipt?.value as { status?: unknown, blockNumber?: unknown } | null | undefined
    if (receipt === null || found === null || found === undefined) continue
    if (found.status === 0) return { status: 'failed' }
    if (found.status !== 1 || typeof found.blockNumber !== 'number') continue
    const now = await readContenthash(reader(), sent.name).catch(() => null)
    if (now === null || now.hash === null || now.hash.toLowerCase() !== sent.hash.toLowerCase()) continue
    // A read from before the block that holds the transaction says nothing of it.
    if (now.block !== undefined && now.block < found.blockNumber) continue
    return { status: 'seen', block: now.block ?? found.blockNumber, proven: receipt.proven && now.proven }
  }
}
