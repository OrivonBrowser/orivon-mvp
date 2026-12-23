// What the Crypto does with a call to a contract a name system declared: finds the declaration of the integration the router asks, reads the chain for the code and for what the
// call changes, and words the call from the declaration only when every provider the person uses confirms it and the code is the code that was checked. A call it does not read is
// the unknown call it is without a declaration. The browser hands over the declaration and the providers' word (`Told`); every read is the Crypto's own.
// (A change of a name at a resolver no declaration names is read by the shape of its call instead, `resolver-call.ts`.)
import { bytesToHex } from '@noble/hashes/utils.js'
import type { NameCallContract, NameCallFunction } from '../../../../contracts/index.js'
import { shortName } from '../../../../trust/mix-words.js'
import type { CryptoFacts } from '../../../../wallet/crypto.js'
import { selectorOf } from '../../../../wallet/eth/abi-read.js'
import { readEthPayload } from '../../../../wallet/eth/eth-decoder.js'
import type { EthReading } from '../../../../wallet/eth/eth-facts.js'
import { parseUnsignedTransaction } from '../../../../wallet/sign-payloads/eth-transaction.js'
import type { EthTransaction } from '../../../../wallet/sign-payloads/eth-transaction.js'
import { ethBody } from '../../../../wallet/sign-payloads/eth.js'
import { openChain } from './chain.js'
import type { ChainCall } from './chain.js'
import { checkCode } from './code-walk.js'
import { callContract, readContract } from './contract-reads.js'
import { withAdded } from './facts-fit.js'
import { MAYBE_INHERITED_WORDS, NAME_CALL_CODE_CHANGED, nameCallCodeChanged, planNameCall, readNameCall } from './name-calls.js'
import type { NameCallAnswer, NameCallContext, NameCallPlan } from './name-calls.js'
import { nowIn, readOfNow, readResolverCall, resolverCall } from './resolver-call.js'
import type { ResolverCall } from './resolver-call.js'
import { confirmedBy } from './pick-words.js'
import type { Told, ToldDeclared } from './told-input.js'

/** All the reads a sheet makes for one declared call together: a slow node delays the sheet by no more, and past it the declaration is not read. */
export const NAME_CALL_READ_MS = 5_000

/** What is said of a described call beside the facts the bytes state. */
export const DESCRIBED_BY = 'Described by'
/** The label of the line that holds the caution on a name's other records. */
export const OTHER_RECORDS_LABEL = 'Other records'
/** A provider's name is cut here so that a few of them and the integration's fit one line. */
const PROVIDER_NAME_CHARS = 24
/** The names `Reading.names` carries. */
const MAX_NAMES = 64
const MAX_NAME_LENGTH = 256
const LOG_TAG = '[wallet] name call'

/** Why a declared call is drawn as the unknown call it is without a declaration: the fixed words of the log line. */
export type NameCallNotRead =
  | 'unconfirmed' | 'pending' | 'some-silent'
  | 'code-changed' | 'implementation-changed' | 'code-unread'
  | 'value-sent' | 'not-canonical' | 'name-outside' | 'name-unreadable' | 'answerer-elsewhere'

export interface NameCallInput {
  readonly payload: Uint8Array
  /** The address that signs, or undefined when its key was not handed over: the call is then not read from a declaration. */
  readonly signer: string | undefined
  /** The names the chain of calls that asked was made for. */
  readonly names: readonly string[]
  readonly told: Told
}

/** What one more read of the declared `now` found, after a call that sets or clears a record was signed: the record the call leaves, still another, or no answer. */
export type Landing = 'landed' | 'pending' | 'unread'

/** A call whose effect one more read of its declared `now` shows. */
export interface LandingCheck {
  readonly entry: NameCallContract
  readonly now: Uint8Array
  readonly landed: (answer: Uint8Array) => boolean
}

export interface NameCallRead {
  /** Set when the declaration words the call: the facts that replace the unknown call's, and the two rows the Crypto writes beside them. */
  readonly reading?: EthReading
  readonly rows: readonly { readonly label: string, readonly value: string }[]
  /** Whether the contract's code is not the code the providers confirmed the declaration of: the sheet says so as a danger. */
  readonly changed: boolean
  /** The names the call changes, for what the browser keeps of them. */
  readonly names: readonly string[]
  readonly landing?: LandingCheck
  /** The line of the log, in fixed words. */
  readonly line: string
}

const sameAddress = (left: string, right: string): boolean => left.toLowerCase() === right.toLowerCase()

/** The transaction of a payload that calls a contract with a selector, or undefined. */
export function callOf (payload: Uint8Array): (EthTransaction & { readonly address: string }) | undefined {
  const body = ethBody('eth-transaction', payload)
  const tx = body === null ? null : parseUnsignedTransaction(body)
  if (tx === null || tx.to === null || tx.data.length < 4 || tx.chainId > BigInt(Number.MAX_SAFE_INTEGER)) return undefined
  return { ...tx, address: `0x${bytesToHex(tx.to)}` }
}

interface Claim {
  readonly declared: ToldDeclared
  readonly fn: NameCallFunction
}

function claimsOn (declared: readonly ToldDeclared[], chainId: bigint, address: string, selector: string): Claim[] {
  return declared.flatMap((each) => {
    const { entry } = each
    const fn = BigInt(entry.chainId) === chainId && sameAddress(entry.address, address) ? entry.functions.find((one) => selectorOf(one.signature) === selector) : undefined
    return fn === undefined ? [] : [{ declared: each, fn }]
  })
}

/** Whether the call sets a contenthash: the one value this browser can say it published. */
const setsContenthash = (fn: NameCallFunction): boolean => fn.shape === 'set-record' && fn.args.some((arg) => arg.role === 'value' && arg.as === 'contenthash')

/** The mismatches that name the proxy's implementation rather than the contract's own code. */
const IMPLEMENTATION_MISMATCH: ReadonlySet<string> = new Set(['mismatch: implementation-slot', 'mismatch: implementation-code-hash', 'mismatch: beacon-slot'])

type ChainLook =
  | { readonly kind: 'read', readonly code: 'proven' | 'unproven', readonly now?: NameCallAnswer, readonly nameOf?: NameCallAnswer }
  | { readonly kind: 'changed', readonly why: 'code-changed' | 'implementation-changed' }
  | { readonly kind: 'unread' }

/** The code against the declaration, then the views the declaration names. */
async function look (call: ChainCall, entry: NameCallContract, fn: NameCallFunction, views: Extract<NameCallPlan, { readonly ok: true }>): Promise<ChainLook> {
  const reading = openChain(call, entry.chainId, NAME_CALL_READ_MS, 'with')
  try {
    const answer = async (declared: unknown, data: Uint8Array | undefined): Promise<NameCallAnswer | undefined> => {
      if (declared === undefined) return undefined
      const got = data === undefined ? undefined : await callContract(entry, data, reading)
      return got === undefined ? 'unread' : { value: got.data, proven: got.proven }
    }
    const [code, now, nameOf] = await Promise.all([readContract(entry, reading), answer(fn.now, views.now), answer(fn.nameOf, views.nameOf)])
    const verdict = checkCode(entry, code.reads)
    if (verdict === 'unread') return { kind: 'unread' }
    if (verdict !== 'match') return { kind: 'changed', why: IMPLEMENTATION_MISMATCH.has(verdict) ? 'implementation-changed' : 'code-changed' }
    return { kind: 'read', code: code.proven ? 'proven' : 'unproven', ...(now === undefined ? {} : { now }), ...(nameOf === undefined ? {} : { nameOf }) }
  } catch {
    return { kind: 'unread' }
  } finally {
    reading.close()
  }
}

/** One read of the declared `now`, to tell whether the call that was signed has been mined: the node's answer is the record the call leaves, or it is not. */
export async function readLanding (call: ChainCall, check: LandingCheck): Promise<Landing> {
  const reading = openChain(call, check.entry.chainId, NAME_CALL_READ_MS, 'with')
  try {
    const got = await callContract(check.entry, check.now, reading)
    return got === undefined ? 'unread' : check.landed(got.data) ? 'landed' : 'pending'
  } catch {
    return 'unread'
  } finally {
    reading.close()
  }
}

/**
 * The reading of a payload under `context`, as `eth-decoder.ts` composes one: the name reader's for a call the declaration describes, with the fee's warnings kept, the unknown call's
 * with a danger for a contract whose code changed, and the plain reading for any other payload. Null for a payload that cannot be read.
 */
export function nameReading (payload: Uint8Array, context: NameCallContext | undefined): EthReading | null {
  const plain = readEthPayload(payload)
  const tx = callOf(payload)
  if (plain?.unclaimed === undefined || tx === undefined || plain.contract === undefined) return plain
  const fee = plain.rows.find((row) => row.label === 'Fee') ?? { label: 'Fee', value: '' }
  const named = readNameCall(plain.contract, tx.chainId, tx.data, tx.value, fee, context)
  if (named !== null) return { ...named, warnings: [...named.warnings, ...plain.warnings], ...(plain.chainId === undefined ? {} : { chainId: plain.chainId }) }
  return nameCallCodeChanged(plain.contract, tx.chainId, tx.data, tx.value, context) ? { ...plain, warnings: [NAME_CALL_CODE_CHANGED, ...plain.warnings] } : plain
}

/** What the contract called answers it holds for the name, or undefined when the node was not asked or did not answer with a contenthash. */
async function heldNow (call: ChainCall, chainId: number, address: string, found: ResolverCall): Promise<Uint8Array | undefined> {
  const data = found.name === undefined ? undefined : readOfNow(found.wire, found.name)
  if (data === undefined) return undefined
  const reading = openChain(call, chainId, NAME_CALL_READ_MS, 'with')
  try {
    const got = await callContract({ address }, data, reading)
    return got === undefined ? undefined : nowIn(got.data)
  } catch {
    return undefined
  } finally {
    reading.close()
  }
}

/** A change of a name at a resolver no declaration names, read by the shape of its call; undefined for any other call. */
async function readByShape (call: ChainCall, input: NameCallInput, tx: EthTransaction & { readonly address: string }): Promise<NameCallRead | undefined> {
  const found = resolverCall(tx.data, tx.value)
  const plain = found === undefined ? null : readEthPayload(input.payload)
  if (found === undefined || plain?.contract === undefined) return undefined
  const now = await heldNow(call, Number(tx.chainId), tx.address, found)
  const fee = plain.rows.find((row) => row.label === 'Fee') ?? { label: 'Fee', value: '' }
  const reading = readResolverCall({ contract: plain.contract, chainId: tx.chainId, call: found, now, published: input.told.published ?? [], fee })
  // A record is written, and nothing here knows whether the name's other records are inherited.
  const rows = found.name === undefined ? [] : [{ label: OTHER_RECORDS_LABEL, value: MAYBE_INHERITED_WORDS }]
  return {
    reading: { ...reading, warnings: [...reading.warnings, ...plain.warnings], ...(plain.chainId === undefined ? {} : { chainId: plain.chainId }) },
    rows, changed: false, names: [], line: `${LOG_TAG} set-record read by its shape`
  }
}

/**
 * The declared call a payload makes, or else the one read by its shape, or undefined for any other. `fee` is the row the transaction's fee goes in. The node is asked only
 * once the providers confirm the declaration.
 */
export async function readNameSystemCall (call: ChainCall, input: NameCallInput): Promise<NameCallRead | undefined> {
  const tx = callOf(input.payload)
  if (tx === undefined) return undefined
  const claims = claimsOn(input.told.declared, tx.chainId, tx.address, `0x${bytesToHex(tx.data.subarray(0, 4))}`)
  if (claims.length === 0) return await readByShape(call, input, tx)
  const nothing = (why: NameCallNotRead, names: readonly string[] = [], landing?: LandingCheck, changed = false): NameCallRead =>
    ({ rows: [], changed, names, line: `${LOG_TAG} not read: ${why}`, ...(landing === undefined ? {} : { landing }) })
  // The integration answers for the name only while the router would ask it, which the browser says: a row that is off, or another than the one asked, does not.
  const answering = claims.find((claim) => claim.declared.answers)
  if (answering === undefined) return nothing('answerer-elsewhere')
  const { declared, fn } = answering
  const { entry, siblings, by: integration } = declared
  const { signer, names } = input
  if (signer === undefined) return nothing('code-unread')
  const shell: NameCallContext = { entry, siblings, integration, providers: [], signer, code: 'unproven', names }
  const plan = planNameCall(tx.address, tx.chainId, tx.data, tx.value, shell)
  if (!plan.ok) return nothing(plan.why)
  // The name the call's arguments spell is first: only the first few of a chain's names are kept, so a long chain never drops the one that changed.
  const changes = [...new Set([...(plan.name === undefined ? [] : [plan.name]), ...names])].filter((name) => name.length <= MAX_NAME_LENGTH).slice(0, MAX_NAMES)
  const landing = plan.now === undefined || plan.landed === undefined ? undefined : { entry, now: plan.now, landed: plan.landed }
  const confirmation = confirmedBy(declared.hash, input.told.providers)
  if (confirmation.kind === 'dormant') return nothing(confirmation.why, changes, landing)
  const chain = await look(call, entry, fn, plan)
  if (chain.kind === 'unread') return nothing('code-unread', changes, landing)
  if (chain.kind === 'changed') return nothing(chain.why, changes, landing, true)
  const providers = confirmation.by.map((name) => shortName(name, PROVIDER_NAME_CHARS))
  const published = setsContenthash(fn) ? input.told.published : undefined
  const context: NameCallContext = {
    entry, siblings, integration, providers, signer, names, code: chain.code,
    ...(chain.now === undefined ? {} : { now: chain.now }), ...(chain.nameOf === undefined ? {} : { nameOf: chain.nameOf }), ...(published === undefined ? {} : { published })
  }
  const reading = nameReading(input.payload, context)
  if (reading === null || reading.headline === readEthPayload(input.payload)?.headline) return nothing('name-unreadable', changes, landing)
  // A record a call writes is followed by the caution in the browser's own cautious words, because nothing here knows whether the name's other records are inherited.
  const rows = [
    { label: DESCRIBED_BY, value: `${shortName(integration, PROVIDER_NAME_CHARS)}, checked by ${providers.join(', ')}` },
    ...(fn.shape === 'set-record' ? [{ label: OTHER_RECORDS_LABEL, value: MAYBE_INHERITED_WORDS }] : [])
  ]
  return { reading, rows, changed: false, names: changes, line: `${LOG_TAG} ${fn.shape} read, code ${chain.code}${declared.id === undefined ? '' : `, by ${declared.id}`}`, ...(landing === undefined ? {} : { landing }) }
}

/** The facts of a contract's changed code: the unknown call's, with the danger that says the code that was checked is not the code the call would run. */
export const withChangedCode = (facts: CryptoFacts): CryptoFacts => withAdded(facts, [{ kind: 'danger', text: NAME_CALL_CODE_CHANGED }])
