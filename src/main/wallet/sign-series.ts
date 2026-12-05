// ETH_0_1's `sendSeries`, up to the signatures: a site's series of transactions, signed after ONE confirmation that shows every step. Each step is built from the fields the site gave
// and nothing else (a nonce, a fee or a sender is never taken from the site), has its place taken among the transactions of the address, and is prepared in full before anyone is
// asked; the sheet is then drawn from the unsigned bytes of each step, one reading each, under the totals of the series, at the risk of the worst step. What is signed is those bytes:
// a prepared payload that is not its step, and a signed transaction that is not its payload or was not signed by the address the sheet named, end the call with nothing sent.
// The signed bytes go to the record that sends them (`series-store.ts`); a call that ends before that, or fails, lets every place go.
import { fail } from '../../broker/errors.js'
import type { CoreCrypto, CryptoRefusal, PlainValue } from '../../wallet/crypto.js'
import { MAX_GAS } from '../../wallet/eth/eth-crypto.js'
import type { EthNetCall } from '../../wallet/eth/eth-crypto.js'
import { gasLimitOfBlock, gasWithMargin } from '../../wallet/eth/gas-margin.js'
import { checkWords, groupedGas, readSeriesTotals } from '../../wallet/eth/series-reading.js'
import { payloadMatches, signedMatches } from '../../wallet/eth/series-verify.js'
import type { StepFields } from '../../wallet/eth/series-verify.js'
import { parseAddress, toChecksumAddress } from '../../wallet/sign-payloads/eth-address.js'
import type { ConfirmChip, ConfirmSpec, OperationScore } from '../shell/confirm-sheet/confirm-spec.js'
import { panelOf } from '../shell/confirm-sheet/panel-body.js'
import { MAX_SERIES_STEPS, MAX_STEP_CHECKS } from '../shell/confirm-sheet/series-body.js'
import type { SeriesBody, SeriesStepView } from '../shell/confirm-sheet/series-body.js'
import type { ProviderContext } from '../standards/standard-router.js'
import type { NameCalls } from './name-call-context.js'
import { tellNameChange } from './name-change-forget.js'
import type { SeriesCheck } from './series-checks.js'
import { confirmed, frame, readRequest } from './sign-flow.js'
import type { RequestReading, SignFlowDeps } from './sign-flow.js'
import { prepareSeries, RANK, refused, signAll } from './sign-plan.js'
import type { PlanJob } from './sign-plan.js'
import type { PlacedTransaction } from './site-transaction.js'
import { mustBeWanted } from './wallet-session.js'
import type { Session } from './wallet-session.js'

const CODE = 'ETH_0_1'
const QUANTITY = /^0x[0-9a-fA-F]{1,64}$/
const MAX_DATA_BYTES = 65_536
const MAX_CHECK_BYTES = 4096
const MIN_GAS = 21_000
const UINT256_MAX = (1n << 256n) - 1n

const STEP_FIELDS: ReadonlySet<string> = new Set(['to', 'data', 'value', 'gas', 'label', 'checks'])
const CHECK_FIELDS: ReadonlySet<string> = new Set(['to', 'data', 'result'])
const ASK_FIELDS: ReadonlySet<string> = new Set(['chainId', 'title', 'steps'])

/** One step as the site asked for it, once its fields were read; `gas` is the site's, or `undefined` for the wallet to estimate. */
interface Step {
  readonly to: string
  readonly toBytes: Uint8Array
  readonly data: Uint8Array
  readonly value: bigint
  readonly valueText: string | undefined
  readonly gas: number | undefined
  readonly label: string | undefined
  readonly checks: readonly SeriesCheck[]
}

interface Ask {
  readonly chainId: number
  readonly title: string | undefined
  readonly steps: readonly Step[]
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Uint8Array)
const onlyFields = (value: Record<string, unknown>, allowed: ReadonlySet<string>): boolean => Object.keys(value).every((key) => allowed.has(key))
const bytesWithin = (value: unknown, max: number): value is Uint8Array => value instanceof Uint8Array && value.length <= max

function checkOf (value: unknown): SeriesCheck | null {
  if (!isRecord(value) || !onlyFields(value, CHECK_FIELDS)) return null
  const to = parseAddress(value['to'])
  const { data, result } = value
  if (to === null || !bytesWithin(data, MAX_CHECK_BYTES) || data.length < 4 || !bytesWithin(result, MAX_CHECK_BYTES)) return null
  return { to: toChecksumAddress(to), data, result }
}

function stepOf (value: unknown): Step | null {
  if (!isRecord(value) || !onlyFields(value, STEP_FIELDS)) return null
  const to = parseAddress(value['to'])
  const { data, value: amount, gas, label, checks } = value
  if (to === null || (data !== undefined && !bytesWithin(data, MAX_DATA_BYTES))) return null
  if (amount !== undefined && !(typeof amount === 'string' && QUANTITY.test(amount) && BigInt(amount) <= UINT256_MAX)) return null
  if (gas !== undefined && !(typeof gas === 'number' && Number.isSafeInteger(gas) && gas >= MIN_GAS && gas <= MAX_GAS)) return null
  if (label !== undefined && typeof label !== 'string') return null
  if (checks !== undefined && !(Array.isArray(checks) && checks.length <= MAX_STEP_CHECKS)) return null
  const read = (checks ?? []).map(checkOf)
  if (read.some((check) => check === null)) return null
  return {
    to: toChecksumAddress(to),
    toBytes: to,
    data: data ?? new Uint8Array(),
    value: amount === undefined ? 0n : BigInt(amount),
    valueText: amount,
    gas,
    label,
    checks: read as SeriesCheck[]
  }
}

/** The series the site asked for, or null when its shape is not one the wallet will build: another field, a bad address or quantity, no step or too many. */
function askOf (ask: unknown): Ask | null {
  if (!isRecord(ask) || !onlyFields(ask, ASK_FIELDS)) return null
  const { chainId, title, steps } = ask
  if (typeof chainId !== 'number' || !Number.isSafeInteger(chainId) || chainId < 1) return null
  if (title !== undefined && typeof title !== 'string') return null
  if (!Array.isArray(steps) || steps.length === 0 || steps.length > MAX_SERIES_STEPS) return null
  const read = steps.map(stepOf)
  return read.some((step) => step === null) ? null : { chainId, title, steps: read as Step[] }
}

const tell = (deps: SignFlowDeps, line: string): void => { (deps.say ?? ((text) => { console.warn(text) }))(line) }

/** The gas limit of a step the site gave none for, or null when the node gave no estimate: the node's estimate with the margin a single transaction has (`gas-margin.ts`). The wallet asks as the Crypto does, so a step is estimated from what the address has now. */
async function estimateOf (net: EthNetCall, from: string, step: Step, blockLimit: number | undefined): Promise<number | null> {
  const estimate = await net('estimateGas', [{ from, to: step.to, ...(step.value === 0n ? {} : { value: `0x${step.value.toString(16)}` }), ...(step.data.length === 0 ? {} : { data: step.data }) }]).catch((): null => null)
  return typeof estimate === 'number' && Number.isSafeInteger(estimate) && estimate > 0 && estimate <= MAX_GAS ? gasWithMargin(estimate, blockLimit) : null
}

/** What a refusal of the Crypto is to the site: its own arguments, or a source that cannot answer now. */
function refusalOf (reason: CryptoRefusal | 'not-placed'): never {
  if (reason === 'bad-arguments' || reason === 'unsupported-operation' || reason === 'sighash' || reason === 'not-placed') return refused()
  throw fail('unavailable', 'no provider can answer this call now')
}

/** The score the whole series is rated at: its lowest, and none when any step has none. */
function lowestScore (scores: readonly OperationScore[]): OperationScore {
  let lowest: OperationScore | undefined
  for (const score of scores) {
    if (score === 'not rated') return 'not rated'
    if (lowest === undefined || lowest === 'not rated' || score.level < lowest.level) lowest = score
  }
  return lowest ?? 'not rated'
}

const worstRisk = (risks: readonly ConfirmSpec['risk'][]): ConfirmSpec['risk'] => risks.reduce((worst, risk) => RANK.indexOf(risk) > RANK.indexOf(worst) ? risk : worst, 'low' as ConfirmSpec['risk'])

async function balanceOf (net: EthNetCall, address: string): Promise<bigint | null> {
  const answer = await net('getBalance', [address, 'latest']).catch((): null => null)
  return typeof answer === 'string' && QUANTITY.test(answer) ? BigInt(answer) : null
}

const BALANCE_SHORT: ConfirmChip = { kind: 'caution', text: 'Your balance may not cover every step' }
const BALANCE_UNREAD: ConfirmChip = { kind: 'caution', text: 'Your balance could not be read, so the sheet cannot say whether it covers every step' }

export interface SeriesJob {
  readonly session: Session
  readonly context: ProviderContext
  readonly crypto: CoreCrypto
  /** The reads of this call, answered again to every step, so the steps share one chain, one set of fees and one count. */
  readonly net: EthNetCall
  /** The series as the site asked for it. */
  readonly ask: unknown
  readonly place: PlanJob['place']
  /** The caller a step's declared call is looked up for: the one that asked for the series. */
  readonly caller: string
  /** Where a step to a contract a name system declared is found; a build with none reads every step as it was always read. */
  readonly nameCalls?: NameCalls
  /** The names the chain that asked carries (`parties.names`), which a step given a name as its hash is matched against. */
  readonly names?: readonly string[]
}

/** A series the person confirmed and the Account signed, whose places the caller still holds until the record that sends it has taken it over. */
export interface SignedSeries {
  readonly chainId: number
  readonly signer: string
  /** The nonce each transaction was signed at, in order. */
  readonly nonces: readonly number[]
  readonly bytes: readonly Uint8Array[]
  readonly checks: readonly (readonly SeriesCheck[])[]
  readonly placed: readonly PlacedTransaction[]
}

/** The signed series, once the person confirmed all of it. Nothing is signed for a call that ends first, and every place is let go when the series is not signed. */
export async function signSeries (deps: SignFlowDeps, job: SeriesJob): Promise<SignedSeries> {
  const { session, context } = job
  // A series is a site's to ask (or an integration's for its site): the browser's own callers never ask one. The provider checked it, and this is the second lock.
  if (session.parties.internal === true) throw fail('denied', 'this call is not allowed')
  mustBeWanted(context)
  const ask = askOf(job.ask)
  if (ask === null) return refused()
  const placed: PlacedTransaction[] = []
  try {
    const signed = await signPlaced(deps, job, ask, placed)
    // A page that left, or a deadline that landed, while the key was used never reads the answer, so nobody will send what was signed.
    mustBeWanted(context)
    return { ...signed, placed }
  } catch (error) {
    for (const each of placed) each.unsigned()
    throw error
  }
}

async function signPlaced (deps: SignFlowDeps, job: SeriesJob, ask: Ask, placed: PlacedTransaction[]): Promise<Omit<SignedSeries, 'placed'>> {
  const { session, context, crypto, net } = job
  // The block is read once, and only when a step has no gas of its own to estimate.
  const blockLimit = ask.steps.some((step) => step.gas === undefined) ? gasLimitOfBlock(await net('getBlock', ['latest']).catch((): null => null)) : undefined
  const gases = await Promise.all(ask.steps.map(async (step) => step.gas ?? await estimateOf(net, session.text, step, blockLimit)))
  mustBeWanted(context)
  const missing = gases.findIndex((gas) => gas === null)
  if (missing >= 0) {
    tell(deps, `[wallet] a series was refused: step ${String(missing + 1)} has no gas limit and the node could not estimate one`)
    return refused()
  }
  const steps = ask.steps.map((step, at): Step & { readonly gas: number } => ({ ...step, gas: gases[at] as number }))
  // Each transaction is built from the fields of its step alone: a nonce and the fees are the wallet's, and the chain is the one the site named and the Crypto checks.
  const transactions = steps.map((step): Record<string, PlainValue> => ({
    to: step.to,
    gas: step.gas,
    chainId: ask.chainId,
    ...(step.valueText === undefined ? {} : { value: step.valueText }),
    ...(step.data.length === 0 ? {} : { data: step.data })
  }))
  const prepared = await prepareSeries({ session, context, crypto, transactions, place: job.place }, placed)
  if (!prepared.ok) return refusalOf(prepared.reason)
  const { members } = prepared
  mustBeWanted(context)

  const nonces = placed.map((each) => (each.args[0] as { readonly nonce: number }).nonce)
  const asked = (step: Step & { readonly gas: number }): StepFields => ({ to: step.toBytes, data: step.data, value: step.value, gas: BigInt(step.gas) })
  for (const [at, { ready }] of members.entries()) {
    if (!payloadMatches(ready.request.payload, asked(steps[at] as Step & { readonly gas: number }), nonces[at] as number, ask.chainId)) {
      tell(deps, `[wallet] a series was refused: step ${String(at + 1)} was prepared with other fields than the site asked for`)
      return refused()
    }
  }
  const totals = readSeriesTotals(members.map(({ ready }) => ready.request.payload), session.text)
  if (totals === null) return refused()

  // Each step is read as the same call sent alone is: a step to a contract a name system declared is read with its name, the others as they always were. The reads run together, so the sheet waits for the slowest of them and no longer.
  const nameCalls = members.map(({ ready }) => job.nameCalls?.start({ payload: ready.request.payload, caller: job.caller, signer: session.text, ...(job.names === undefined ? {} : { names: job.names }) }))
  const readings: RequestReading[] = await Promise.all(members.map(async ({ ready }, at) => {
    const nameCall = nameCalls[at]
    return await readRequest(deps, { session, context, code: CODE, request: ready.request, style: 'parts', rows: placed[at]?.rows ?? [], ...(nameCall === undefined ? {} : { nameCall }) })
  }))
  const balance = await balanceOf(net, session.text)
  mustBeWanted(context)

  const views = readings.map((reading, at): SeriesStepView => {
    const step = steps[at] as Step & { readonly gas: number }
    return {
      number: at + 1,
      facts: reading.facts,
      risk: reading.risk,
      score: reading.score,
      ...(reading.explained === undefined ? {} : { explained: reading.explained }),
      ...(step.label === undefined ? {} : { label: step.label }),
      checks: step.checks.map((check) => checkWords(check, session.text)),
      gas: `${groupedGas(step.gas)}${ask.steps[at]?.gas === undefined ? ' (estimated)' : ''}`
    }
  })
  const count = steps.length
  const chips = balance === null ? [BALANCE_UNREAD] : balance < totals.mostWei ? [BALANCE_SHORT] : []
  const facts = { headline: count === 1 ? 'Send 1 transaction' : `Send ${String(count)} transactions in a row`, rows: totals.rows, chips }
  const verb = count === 1 ? 'send 1 transaction' : `send ${String(count)} transactions, one after another`
  const framed = await frame(deps, { session, context, code: CODE, verb, confirmLabel: 'Send all' }, facts, worstRisk(views.map((view) => view.risk)), lowestScore(views.map((view) => view.score)))
  // The steps replace the body `frame` made for the Account, so the Account's panel is named beside them: the sheet lays it under the steps, and an Account that signs in its panel has it.
  const panel = panelOf(framed.spec.body)
  const body: SeriesBody = { kind: 'series', ...(ask.title === undefined ? {} : { title: ask.title }), steps: views, ...(panel === undefined ? {} : { panel }) }

  const signed = await confirmed(deps, {
    session,
    context,
    spec: { ...framed.spec, body },
    place: framed.place,
    entry: members.map(({ ready }, at) => ({ kind: 'sign' as const, operation: ready.request.payloadType, scheme: ready.request.scheme, path: ready.request.path, headline: readings[at]?.facts.headline ?? '' })),
    onConfirm: () => { for (const each of placed) each.confirmed() },
    act: signAll({
      deps,
      session,
      context,
      crypto,
      members,
      placed,
      check: async (at, raw) => {
        const same = await signedMatches(raw, (members[at] as (typeof members)[number]).ready.request.payload, session.text)
        if (!same) tell(deps, `[wallet] a series was not sent: step ${String(at + 1)} was signed as another transaction than the one shown`)
        return same
      }
    })
  })
  // The series is signed whole or not at all: only now are the names its declared steps change not what the browser kept of them.
  for (const nameCall of nameCalls) tellNameChange(deps.nameChanged, nameCall, session.root)
  return { chainId: ask.chainId, signer: session.text, nonces, bytes: signed, checks: steps.map((step) => step.checks) }
}
