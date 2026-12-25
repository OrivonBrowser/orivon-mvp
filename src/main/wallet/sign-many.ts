// Several transactions the person confirms once, as a Crypto's `prepare` answered them (`many`): a site's series, or a storage plan. Core takes a place for each among the
// transactions of the address, has the Crypto prepare each at its number, reads them together with `readMany` (and one by one for a series, for its steps), asks the person once,
// and then has the Account sign every one and the Crypto finish every answer, or none is kept. Core reads no byte of a payload: the bytes the Account signs are the bytes the
// Crypto was handed to read. What a plan or series is allowed to carry is the Crypto's to say in `prepare`; that it is all or none, one confirmation and sent in order is core's.
import { fail } from '../../broker/errors.js'
import { USE_LIMITS } from '../../contracts/index.js'
import type { SignRequest } from '../../wallet/account.js'
import type { AnsweredKey, CryptoFacts, PlainValue } from '../../wallet/crypto.js'
import { decodePlain, encodePlain } from '../../wallet/plain-wire.js'
import { providerNameShown } from '../../trust/provider-name.js'
import { riskLevelOf } from '../consent/risk-scale.js'
import type { ConfirmFacts, ConfirmSpec, OperationScore, ReadBy } from '../shell/confirm-sheet/confirm-spec.js'
import { panelOf } from '../shell/confirm-sheet/panel-body.js'
import { MAX_SERIES_STEPS, MAX_STEP_CHECKS, MAX_STEP_ROWS } from '../shell/confirm-sheet/series-body.js'
import type { SeriesBody, SeriesStepView } from '../shell/confirm-sheet/series-body.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import { failedSaying } from '../standards/failure-words.js'
import type { ProviderContext, ServedParties } from '../standards/standard-router.js'
import { judgedBy } from './answer-finish.js'
import { chunksOf } from './batch-chunks.js'
import { withAsks, withinRows } from './confirm-facts.js'
import type { About, CryptoClient, ReadNetwork, Reading, Subject, Told } from './crypto-client.js'
import { MAX_RULES_TEXT } from './integration-crypto.js'
import type { SeriesCheck } from './series-checks.js'
import { answered, confirmed, CUT_SHORT, frame } from './sign-flow.js'
import type { Failed, RequestReading, SignFlowDeps } from './sign-flow.js'
import { addressInTheWay } from './places.js'
import type { TakenPlace } from './places.js'
import { keyUnder, mustBeWanted } from './wallet-session.js'
import type { Session } from './wallet-session.js'

/** The group of a function whose transactions the person reads one by one; the transactions of any other are read together. */
export const SERIES_GROUP = 'series'

const MAX_PLAN_STEPS = 256
const MAX_CHECK_BYTES = 4096
const MAX_CHECK_TARGET = 128
/** Times a step's `prepare` may ask for keys before it answers its request. */
const MAX_KEY_ROUNDS = 2
/** What a call of `readMany` carries beside its requests (the text read so far, the step's conditions, the keys and the arguments' own shape). */
const READ_BESIDE_BYTES = MAX_RULES_TEXT + 65_536

export interface ManyJob {
  readonly session: Session
  readonly context: ProviderContext
  readonly parties: ServedParties
  readonly crypto: CryptoClient
  /** What the Crypto is told of the call; `checks` is added per step. */
  readonly about: About
  /** One operation text for each transaction, as `prepare` wrote them, and one text of conditions and data contract for each, or none for any. */
  readonly many: readonly string[]
  readonly checks: readonly string[]
  /** What the Crypto says the person is asked to do, drawn among its own words. */
  readonly asks?: string
  readonly group: string
}

/** One step of a series as the sheet draws it alone: its reading, and what is told once every signature was made (names whose records it changes). */
export interface StepReading {
  readonly reading: RequestReading & {
    /** The words of the conditions the step is sent under, as the Crypto read them. */
    readonly conditions: readonly string[]
    /** What the Crypto was told beside the step's bytes, which the reading of them all is told too. */
    readonly told?: Told
    /** The Crypto could not read the step. */
    readonly unread?: true
  }
  readonly signed?: () => void
}

export interface ManyDeps {
  readonly flow: SignFlowDeps
  /** Reads one prepared step as a call sent alone is read (`read`, what is told, the score); `rows` are the shell's own lines. */
  readonly readStep: (job: { readonly session: Session, readonly context: ProviderContext, readonly crypto: CryptoClient, readonly request: SignRequest, readonly keys: readonly AnsweredKey[], readonly about: About, readonly rows: TakenPlace['rows'] }) => Promise<StepReading>
  /** The level of the contracts a reading named, the lowest of them, or 'not rated'. */
  readonly rate: (subjects: readonly Subject[]) => Promise<OperationScore>
}

export interface SignedMany {
  readonly chainId: number
  /** What the Crypto called the network and the coin of its fees. */
  readonly network?: ReadNetwork
  readonly signer: string
  readonly nonces: readonly number[]
  readonly bytes: readonly Uint8Array[]
  readonly checks: readonly (readonly SeriesCheck[])[]
  /** The data contract each one creates, or null. */
  readonly pointers: readonly (string | null)[]
  readonly placed: readonly TakenPlace[]
}

/** One transaction the Crypto asked for: its fields, what the sheet says of it in the site's words, and what core keeps with it. */
interface Step {
  readonly transaction: Readonly<Record<string, PlainValue>>
  readonly label?: string
  readonly title?: string
  readonly estimated: boolean
  readonly checksText: string
  readonly checks: readonly SeriesCheck[]
  readonly pointer: string | null
}

/** One step once the Crypto prepared it: what it was asked, the request the Account signs and what the Crypto keeps for `finish`. */
interface Member {
  readonly operation: { readonly name: string, readonly args: readonly PlainValue[] }
  readonly request: SignRequest
  readonly carry?: string
}

const isRecord = (value: unknown): value is Readonly<Record<string, PlainValue>> => typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Uint8Array)

const refused = (): never => { throw fail('invalid', 'the request was refused') }
const unavailable = (): never => { throw fail('unavailable', 'no provider can answer this call now') }

/** The Crypto answered something no `many` can be: counted against it, and the call ends with nothing asked of anyone. */
function broke (job: Pick<ManyJob, 'crypto'>, reason: string): never {
  job.crypto.strike(reason)
  return unavailable()
}

const isBytes = (value: unknown, min: number): value is Uint8Array => value instanceof Uint8Array && value.length >= min && value.length <= MAX_CHECK_BYTES

function checkOf (value: unknown): SeriesCheck | null {
  if (!isRecord(value)) return null
  const { to, data, result } = value
  return typeof to === 'string' && to.length > 0 && to.length <= MAX_CHECK_TARGET && isBytes(data, 4) && isBytes(result, 0) ? { to, data, result } : null
}

/** The conditions and data contract one `checks` text holds, or null when it holds anything else. */
function keptOf (text: string): { readonly checks: readonly SeriesCheck[], readonly pointer: string | null } | null {
  const read = decodePlain(text, MAX_RULES_TEXT)
  if (!isRecord(read)) return null
  const { conditions, pointer } = read
  if (!Array.isArray(conditions) || conditions.length > MAX_STEP_CHECKS || (pointer !== null && !(typeof pointer === 'string' && pointer.length <= MAX_CHECK_TARGET))) return null
  const checks = (conditions as PlainValue[]).map(checkOf)
  return checks.some((check) => check === null) ? null : { checks: checks as SeriesCheck[], pointer }
}

/** What `prepare` writes for a step with no condition and no data contract. A series is read with one even when it wrote none, which tells the Crypto it is no storage plan. */
const NO_CHECKS = encodePlain({ conditions: [], pointer: null }, MAX_RULES_TEXT) as string

/** The steps the Crypto's texts spell. Core reads of each only what it adds or keeps: the number it signs at is core's, so a text that names one is refused. */
function stepsOf (job: ManyJob): readonly Step[] {
  const { many, checks, group } = job
  const series = group === SERIES_GROUP
  const most = series ? MAX_SERIES_STEPS : MAX_PLAN_STEPS
  if (many.length === 0 || many.length > most || (checks.length !== 0 && checks.length !== many.length)) return broke(job, 'answered a number of transactions the browser does not ask a person about')
  return many.map((text, at): Step => {
    const read = decodePlain(text, MAX_RULES_TEXT)
    const args = isRecord(read) && Array.isArray(read['args']) ? read['args'] as PlainValue[] : []
    const transaction = args[0]
    const checksText = checks[at] ?? NO_CHECKS
    const kept = keptOf(checksText)
    if (!isRecord(read) || read['name'] !== 'signTransaction' || args.length !== 1 || !isRecord(transaction) || 'nonce' in transaction || kept === null) return broke(job, 'answered a transaction of a series in a shape the browser does not place')
    // Only a series is sent under conditions: one named for a plan would be kept by nobody.
    if (!series && kept.checks.length > 0) return broke(job, 'answered a condition for transactions that are sent under none')
    const { label, title, estimated } = read
    if ([label, title].some((words) => words !== undefined && typeof words !== 'string') || (estimated !== undefined && typeof estimated !== 'boolean')) return broke(job, 'answered words for a step that are not text')
    return {
      transaction,
      ...(typeof label === 'string' ? { label } : {}),
      ...(typeof title === 'string' ? { title } : {}),
      estimated: estimated === true,
      checksText,
      ...kept
    }
  })
}

/** The number of the network every step is for. A transaction is sent on the network the browser uses, so a step for another one, or two, is refused. */
async function chainOfSteps (job: ManyJob, steps: readonly Step[], chain: () => Promise<unknown>): Promise<number> {
  const first = steps[0]?.transaction['chainId']
  if (typeof first !== 'number' || !Number.isSafeInteger(first) || first < 1 || steps.some((step) => step.transaction['chainId'] !== first)) return broke(job, 'answered transactions that are not all for one network')
  if (await chain() !== first) return refused()
  return first
}

/** Takes the place of one step, with the number it signs at when it follows another of the same run: undefined for a step that has none. */
export type PlaceStep = (operation: Member['operation'], given?: number) => Promise<TakenPlace | undefined>

/** The Crypto's request for one step at its number, with the keys it asked for, which the Account is asked for here and no earlier than it asked. */
async function prepareStep (job: ManyJob, operation: Member['operation'], keys: Map<string, AnsweredKey>, place: number): Promise<Member> {
  const { session, context, crypto } = job
  const about = { ...job.about, place }
  const source = session.source
  for (let round = 0; round <= MAX_KEY_ROUNDS; round += 1) {
    const asked = await crypto.prepare(operation, source, keys.size === 0 ? null : [...keys.values()], about, keyUnder(session))
    mustBeWanted(context)
    if (!asked.ok) return asked.reason === 'bad-arguments' || asked.reason === 'unsupported-operation' || asked.reason === 'sighash' ? refused() : unavailable()
    if (asked.kind !== 'sign' && asked.kind !== 'keys') return broke(job, 'answered a step of a series with something that is not a request to sign')
    for (const { scheme, path } of asked.keys) {
      const name = `${scheme}\n${path}`
      if (keys.has(name)) continue
      const publicKey = await session.readKey(scheme, path)
      mustBeWanted(context)
      if (publicKey === null) return unavailable()
      keys.set(name, { scheme, path, publicKey })
    }
    if (asked.kind === 'sign') return { operation, request: asked.request, ...(asked.carry === undefined ? {} : { carry: asked.carry }) }
  }
  return broke(job, 'kept asking for keys')
}

/** Takes a place for each step, the first after every payment of the address and the others in a row behind it, and has the Crypto prepare each at it. `placed` holds each place as it is taken, so that the caller can let every one go. */
async function prepareSteps (job: ManyJob, steps: readonly Step[], place: PlaceStep, placed: TakenPlace[], keys: Map<string, AnsweredKey>): Promise<Member[]> {
  const members: Member[] = []
  let first = 0
  for (const [at, step] of steps.entries()) {
    const operation = { name: 'signTransaction', args: [step.transaction] }
    const taken = await place(operation, at === 0 ? undefined : first + at)
    if (taken === undefined) return refused()
    placed.push(taken)
    if (at === 0) first = taken.place
    else if (taken.replaces) throw addressInTheWay()
    members.push(await prepareStep(job, operation, keys, taken.place))
  }
  return members
}

/** A request as the Crypto is handed it: its own copy of the bytes the Account will sign. */
const handed = (request: SignRequest): SignRequest => ({ ...request, payload: request.payload.slice() })

/** The reading of every request, asked in chunks a call can carry; the last answer is the reading of all. Null when the Crypto gave none. */
async function readTogether (job: ManyJob, members: readonly Member[], keys: readonly AnsweredKey[], about: About, told: ReadonlyArray<Told | null>): Promise<Reading | null> {
  const requests = members.map((member) => member.request)
  const budget = USE_LIMITS.callPayloadBytes - READ_BESIDE_BYTES - (about.checks?.length ?? 0) - (told.length === 0 ? 0 : JSON.stringify(told).length)
  let soFar: string | null = null
  let reading: Reading | null = null
  for (const [from, to] of chunksOf(requests, budget)) {
    reading = await job.crypto.readMany(requests.slice(from, to).map(handed), keys, about, soFar, told.length === 0 ? undefined : told.slice(from, to))
    mustBeWanted(job.context)
    if (reading === null) return null
    if (to < requests.length && reading.soFar === undefined) return broke(job, 'read part of a series and kept nothing of it')
    soFar = reading.soFar ?? null
  }
  return reading
}

/** A Crypto's facts, drawn as its words under its name: every row is the request's own and every chip the Crypto's. */
function drawnFacts (facts: CryptoFacts): ConfirmFacts {
  return {
    headline: facts.headline,
    rows: facts.rows.map((row) => ({ label: row.label, value: row.value, payload: true })),
    chips: facts.chips.map((chip) => ({ kind: chip.kind, text: chip.text, quoted: true }))
  }
}

const readByOf = (deps: ManyDeps, crypto: CryptoClient): ReadBy => ({ name: providerNameShown(crypto.by.name, []), level: deps.flow.levelOfRow?.(crypto.by.id) ?? null, quoted: true })

const RISKS: readonly ConfirmSpec['risk'][] = ['low', 'medium', 'high', 'severe']
const worstRisk = (risks: readonly ConfirmSpec['risk'][]): ConfirmSpec['risk'] => risks.reduce((worst, risk) => RISKS.indexOf(risk) > RISKS.indexOf(worst) ? risk : worst, 'low' as ConfirmSpec['risk'])

/** A Crypto that says no risk is asked at High. */
const riskOf = (reading: Reading): ConfirmSpec['risk'] => riskLevelOf(reading.risk ?? 8)

const UNREAD_WORDS = 'Your browser could not read every transaction, so you were not asked and none was signed.'
const UNSHOWN_WORDS = 'Your browser could not show every condition of a step, so you were not asked and none was signed.'

/** Several transactions are never put to a person who cannot be shown each of them: the call ends in plain words, before any sheet. */
function unshown (words: string, code: string): never {
  noteProblem({ area: 'wallet', summary: 'A site asked you to confirm several transactions at once, and was refused because they could not all be shown to you.', code, detail: words })
  throw failedSaying(words)
}

/** The lowest score of the steps, and none when any step has none. */
function lowestScore (scores: readonly OperationScore[]): OperationScore {
  let lowest: Exclude<OperationScore, 'not rated'> | undefined
  for (const score of scores) {
    if (score === 'not rated') return 'not rated'
    if (lowest === undefined || score.level < lowest.level) lowest = score
  }
  return lowest ?? 'not rated'
}

const grouped = (value: number): string => value.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')

/** The words of the gas limit a step is signed with, as the sheet states them. */
const gasWords = (step: Step): string => {
  const gas = step.transaction['gas']
  return typeof gas === 'number' ? `${grouped(gas)}${step.estimated ? ' (estimated)' : ''}` : 'not stated'
}

/** The sheet of the steps and what the Account does once the person confirmed: every step signed and finished, or none kept. */
async function askAndSign (deps: ManyDeps, job: ManyJob, steps: readonly Step[], members: readonly Member[], placed: readonly TakenPlace[], keys: readonly AnsweredKey[]): Promise<{ readonly bytes: Uint8Array[], readonly network?: ReadNetwork }> {
  const { session, context, crypto, about, group } = job
  const series = group === SERIES_GROUP
  const readings: StepReading[] = series
    ? await Promise.all(members.map(async (member, at) => await deps.readStep({ session, context, crypto, request: handed(member.request), keys, about: { ...about, checks: (steps[at] as Step).checksText }, rows: placed[at]?.rows ?? [] })))
    : []
  // A series is read with its conditions, a plan without: that is how the Crypto tells a plan of storage from a series.
  const whole = await readTogether(job, members, keys, series ? { ...about, checks: (steps[0] as Step).checksText } : about, readings.map((each) => each.reading.told ?? null))
  if (whole === null || readings.some((each) => each.reading.unread === true)) return unshown(UNREAD_WORDS, 'series-not-read')
  // The sender holds each step to its conditions, so the person is shown the words of every one.
  if (readings.some((each, at) => each.reading.conditions.length !== (steps[at] as Step).checks.length)) return unshown(UNSHOWN_WORDS, 'series-condition-not-shown')
  const facts = withinRows(withAsks(drawnFacts(whole.facts), job.asks))
  const risk = worstRisk([riskOf(whole), ...readings.map((each) => each.reading.risk)])
  const score = series ? lowestScore(readings.map((each) => each.reading.score)) : whole.subjects.length === 0 ? 'not rated' : await deps.rate(whole.subjects)
  mustBeWanted(context)
  const verb = members.length === 1 ? 'send 1 transaction' : `send ${String(members.length)} transactions, one after another`
  const readBy = readByOf(deps, crypto)
  const framed = await frame(deps.flow, { session, context, code: crypto.code, verb, confirmLabel: 'Sign and send' }, facts, risk, score, undefined, readBy)

  let spec = framed.spec
  if (series) {
    const views = readings.map(({ reading }, at): SeriesStepView => {
      const step = steps[at] as Step
      return {
        number: at + 1,
        facts: withinRows(reading.facts, MAX_STEP_ROWS),
        risk: reading.risk,
        score: reading.score,
        ...(reading.explained === undefined ? {} : { explained: reading.explained }),
        ...(step.label === undefined ? {} : { label: step.label }),
        checks: reading.conditions,
        gas: gasWords(step)
      }
    })
    // The steps replace the body `frame` made for the Account, so the Account's panel is named beside them: the sheet lays it under the steps.
    const panel = panelOf(framed.spec.body)
    const title = steps[0]?.title
    const body: SeriesBody = { kind: 'series', ...(title === undefined ? {} : { title }), steps: views, ...(panel === undefined ? {} : { panel }) }
    spec = { ...framed.spec, body }
  }

  const bytes = await confirmed(deps.flow, {
    session,
    context,
    spec,
    place: framed.place,
    entry: members.map(({ request }, at) => ({ kind: 'sign' as const, operation: request.payloadType, scheme: request.scheme, path: request.path, headline: (readings[at]?.reading.facts ?? facts).headline, readBy: readBy.name })),
    onConfirm: () => { for (const each of placed) each.confirmed() },
    act: async (signal) => {
      const signed = await signAll(deps, job, members, placed, keys, signal)
      // Every signature is made: only now are the names the steps change not what the browser kept of them.
      if (signed.ok) for (const each of readings) each.signed?.()
      return signed
    }
  })
  return { bytes, ...(whole.network === undefined ? {} : { network: whole.network }) }
}

/**
 * What the Account does once the person confirmed: every step signed in order and finished by the Crypto, or an end with the signed ones left to the caller to let go. The
 * Account is asked for the steps in calls of at most `MAX_BATCH_REQUESTS` (`accountOperateMany`, when it offers it, and a step alone in its call goes as one request), else one
 * at a time, and one at a time when its first call to sign several answers `unsupported`. All or none: every answer is finished before any is kept, and no place is marked
 * signed until every step has passed. The work stops where it is when `signal` fires: an answer that comes after it is neither finished nor kept.
 */
async function signAll (deps: ManyDeps, job: ManyJob, members: readonly Member[], placed: readonly TakenPlace[], keys: readonly AnsweredKey[], signal: AbortSignal): Promise<{ readonly ok: true, readonly value: Uint8Array[] } | Failed> {
  const { session, context, crypto } = job
  const kept: Uint8Array[] = []
  /** What `finish` names each step's signed bytes, for the ledger to look them up by. */
  const ids: (string | undefined)[] = []
  /** Has the Crypto finish the signature of step `at`, and keeps the result; the end of the work when it is not kept. */
  const keep = async (at: number, signature: Uint8Array): Promise<Failed | undefined> => {
    const { operation, carry } = members[at] as Member
    const done = await crypto.finish(operation, carry, signature, keys)
    if (signal.aborted) return CUT_SHORT
    const finished = answered(deps.flow, session, judgedBy(crypto, done, 'signature'))
    if (!finished.ok) return finished
    if (!(finished.value instanceof Uint8Array)) return { ok: false, reason: 'failed' }
    kept.push(finished.value)
    ids.push(done.ok ? done.sent?.id : undefined)
    return undefined
  }
  const { accountId } = session.address
  const scope = { serving: context, signal }
  const requests = members.map((member) => member.request)
  const many = session.account.accountOperateMany?.bind(session.account)
  let batching = true
  let batched = false
  for (const [from, to] of chunksOf(requests)) {
    mustBeWanted(context)
    if (signal.aborted) return CUT_SHORT
    if (batching && many !== undefined && to - from > 1) {
      const done = await many(accountId, requests.slice(from, to), scope)
      if (signal.aborted) return CUT_SHORT
      if (done.ok) {
        // One signature for each request, or nothing: an Account that answers any other number is no Account that signed them.
        if (done.signatures.length !== to - from) return { ok: false, reason: 'failed' }
        batched = true
        for (let at = from; at < to; at += 1) {
          const ended = await keep(at, done.signatures[at - from] as Uint8Array)
          if (ended !== undefined) return ended
        }
        continue
      }
      // An Account that does not sign several at once is asked one at a time, when it said so before it signed any.
      if (done.reason !== 'unsupported' || batched) return done
      batching = false
    }
    for (let at = from; at < to; at += 1) {
      mustBeWanted(context)
      if (signal.aborted) return CUT_SHORT
      const done = await session.account.accountOperate(accountId, requests[at] as SignRequest, scope)
      if (!done.ok) return done
      if (signal.aborted) return CUT_SHORT
      const ended = await keep(at, done.signature)
      if (ended !== undefined) return ended
    }
  }
  for (const [at, signature] of kept.entries()) placed[at]?.signed(signature, ids[at])
  return { ok: true, value: kept }
}

/** The signed transactions, once the person confirmed all of them. Nothing is signed for a call that ends first, and every place is let go when they are not all signed. */
export async function signMany (deps: ManyDeps, job: ManyJob, place: PlaceStep, chain: () => Promise<unknown>): Promise<SignedMany> {
  const { session, context } = job
  // A series or a plan is a site's to ask, or an integration's for its site: the browser's own callers never ask one.
  if (session.parties.internal === true) throw fail('denied', 'this call is not allowed')
  mustBeWanted(context)
  const steps = stepsOf(job)
  const chainId = await chainOfSteps(job, steps, chain)
  mustBeWanted(context)
  const placed: TakenPlace[] = []
  try {
    const keys = new Map<string, AnsweredKey>()
    const members = await prepareSteps(job, steps, place, placed, keys)
    const { bytes, network } = await askAndSign(deps, job, steps, members, placed, [...keys.values()])
    // A page that left, or a deadline that landed, while the key was used never reads the answer, so nobody will send what was signed.
    mustBeWanted(context)
    return {
      chainId,
      ...(network === undefined ? {} : { network }),
      signer: session.text,
      nonces: placed.map((each) => each.place),
      bytes,
      checks: steps.map((step) => step.checks),
      pointers: steps.map((step) => step.pointer),
      placed
    }
  } catch (error) {
    for (const each of placed) each.unsigned()
    throw error
  }
}
