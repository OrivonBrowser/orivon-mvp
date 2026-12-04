// ETH_0_1's `signTransactions`: a series of transactions the browser's own EthFS node planned, signed after ONE confirmation. The sheet is the
// ordinary one with the series' facts: they are read from the unsigned bytes of every member (`readEthPlan`), the members are prepared in full
// before the person is asked, and what is signed afterwards is those bytes and no others. A member the sheet did not show cannot be signed,
// and a series that changes asks again, because a new call prepares and shows its own. The members' nonces are taken through the door a site's own
// transaction takes its nonce through (`site-transaction.ts`): the first after the payments of the address, the others in a row behind it, and every one stays
// held until the EthFS node tells how its send ended, so no payment is signed at a nonce of the series and the series is never signed at a payment's.
// Taking the places and preparing (`prepareSeries`), the sheet and the signing of all or none (`signShown`, `signAll`) are the part a site's series (`sign-series.ts`) and a storage plan
// (`sign-storage.ts`) share; their checks are their own.
import { fail } from '../../broker/errors.js'
import { ETHFS_PRINCIPAL } from '../../broker/policy/principal.js'
import type { AccountRefusal, SignRequest } from '../../wallet/account.js'
import type { CryptoProvider, CryptoRefusal, PlainValue, PreparedOperation } from '../../wallet/crypto.js'
import type { EthNetCall } from '../../wallet/eth/eth-crypto.js'
import type { FactRow } from '../../wallet/eth/eth-facts.js'
import { readEthPlan } from '../../wallet/eth/plan-reading.js'
import type { PlanReading } from '../../wallet/eth/plan-reading.js'
import { screenPayload } from '../../wallet/policy/sign-screening.js'
import type { ScreeningRisk } from '../../wallet/policy/sign-screening.js'
import type { ProviderContext } from '../standards/standard-router.js'
import { finishing } from './answer-finish.js'
import { originOf } from './asking-place.js'
import { chunksOf } from './batch-chunks.js'
import { withWarnings } from './confirm-facts.js'
import { rateOperation } from './operation-rating.js'
import { answered, confirmed, CUT_SHORT, frame } from './sign-flow.js'
import type { SignFlowDeps } from './sign-flow.js'
import { addressInTheWay } from './site-transaction.js'
import type { PlacedTransaction } from './site-transaction.js'
import { mustBeWanted } from './wallet-session.js'
import type { Session } from './wallet-session.js'

const CODE = 'ETH_0_1'
export const RANK: readonly ScreeningRisk[] = ['low', 'medium', 'high', 'severe']

/** The reads of one series made once and answered again to every member, so the members share one chain id and one set of fees and the site is counted for four reads, not four hundred. */
export function memoized (net: EthNetCall): EthNetCall {
  const answers = new Map<string, Promise<unknown>>()
  return async (fn, args) => {
    const key = `${fn}\n${JSON.stringify(args)}`
    const known = answers.get(key)
    if (known !== undefined) return await known
    const asked = net(fn, args)
    answers.set(key, asked)
    return await asked
  }
}

export interface PlanJob {
  readonly session: Session
  readonly context: ProviderContext
  readonly crypto: CryptoProvider
  /** The members as the module shaped them: to, data, value, gas and chainId. */
  readonly transactions: readonly unknown[]
  /** Takes the place of one member among the transactions of the address, held until its send is told; none when the member is not one a place can be taken for. */
  readonly place: (args: readonly unknown[]) => Promise<PlacedTransaction | undefined>
}

/** One member of a series once the Crypto prepared it: what it was asked and the request the Account will sign. */
export interface Member {
  readonly operation: { readonly name: string, readonly args: readonly PlainValue[] }
  readonly ready: PreparedOperation & { readonly ok: true }
}

export const refused = (): never => { throw fail('invalid', 'the request was refused') }

const isMember = (member: unknown): member is Record<string, PlainValue> => typeof member === 'object' && member !== null && !Array.isArray(member)

export interface PrepareJob {
  readonly session: Session
  readonly context: ProviderContext
  readonly crypto: CryptoProvider
  /** The transactions as the Crypto is asked for them, in order, without a nonce. */
  readonly transactions: readonly Record<string, PlainValue>[]
  readonly place: PlanJob['place']
}

export type Prepared = { readonly ok: true, readonly members: readonly Member[] } | { readonly ok: false, readonly reason: CryptoRefusal | 'not-placed' }

/**
 * Takes a place for each transaction, the first after every payment of its address and the others in a row behind it, and has the Crypto prepare each at its nonce. `placed` holds
 * each place as it is taken, so that whoever called can let every one go when the series ends unsigned. A series replaces nothing: a nonce that an earlier transaction of the
 * address, not in a block yet, already uses is one it waits for.
 */
export async function prepareSeries (job: PrepareJob, placed: PlacedTransaction[]): Promise<Prepared> {
  const { session, crypto } = job
  const members: Member[] = []
  let first = 0
  for (const [at, transaction] of job.transactions.entries()) {
    const taken = await job.place(at === 0 ? [transaction] : [{ ...transaction, nonce: first + at }])
    if (taken === undefined) return { ok: false, reason: 'not-placed' }
    placed.push(taken)
    const nonce = (taken.args[0] as { readonly nonce: number }).nonce
    if (at === 0) first = nonce
    else if (taken.replaces) throw addressInTheWay()
    const operation = { name: 'signTransaction', args: [{ ...transaction, nonce }] as readonly PlainValue[] }
    const ready = await crypto.prepare(operation, session.source)
    if (!ready.ok) return { ok: false, reason: ready.reason }
    members.push({ operation, ready })
  }
  return { ok: true, members }
}

export interface SignJob {
  readonly deps: Pick<SignFlowDeps, 'say' | 'strike' | 'entryOf'>
  readonly session: Session
  readonly context: ProviderContext
  readonly crypto: CryptoProvider
  readonly members: readonly Member[]
  readonly placed: readonly PlacedTransaction[]
  /** Judges the bytes signed for the member `at` before they are kept; false ends the signing with nothing sent. */
  readonly check?: (at: number, raw: Uint8Array) => Promise<boolean>
}

/** What `act` returns when the Account's work ended without a signature for every member. */
type Ended = { readonly ok: false, readonly reason: AccountRefusal }

/**
 * What the Account does once the person confirmed: every member signed in order, or an end with the signed ones left to the caller to let go. The Account is asked
 * for the members in calls of at most `MAX_BATCH_REQUESTS` (`accountOperateMany`, when it offers it, and a member alone in its call goes as one request), else one at a
 * time, and one at a time when its first call to sign several answers `unsupported`. All or none: every signature passes the wallet's check and the series' own before any
 * is kept, and no place is marked signed until every member has passed, so a signature that fails after the Account made the rest sends none of them. The work stops
 * where it is when `signal` fires (the person's Cancel, the page leaving): an answer that comes after it is neither judged nor kept.
 */
export function signAll (job: SignJob): (signal: AbortSignal) => Promise<{ readonly ok: true, readonly value: Uint8Array[] } | Ended> {
  const { deps, session, context, crypto, members, placed } = job
  return async (signal) => {
    const kept: Uint8Array[] = []
    /** Judges the signature the Account answered for member `at`, and keeps it; the end of the work when it is not kept. */
    const keep = async (at: number, signature: Uint8Array): Promise<Ended | undefined> => {
      const { operation, ready } = members[at] as Member
      const judged = await finishing(crypto, operation, ready, session)(signature)
      if (signal.aborted) return CUT_SHORT
      const finished = answered(deps, session, judged)
      if (!finished.ok) return finished
      if (!(finished.value instanceof Uint8Array)) return { ok: false, reason: 'failed' }
      if (job.check !== undefined && !await job.check(at, finished.value)) return { ok: false, reason: 'failed' }
      if (signal.aborted) return CUT_SHORT
      kept.push(finished.value)
      return undefined
    }
    const { accountId } = session.address
    const scope = { serving: context, signal }
    const requests = members.map(({ ready }) => ready.request)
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
    for (const [at, signature] of kept.entries()) placed[at]?.signed(signature)
    return { ok: true, value: kept }
  }
}

/** The signed transactions of the series, in its order, once the person confirmed all of it. */
export async function signPlan (deps: SignFlowDeps, job: PlanJob): Promise<Uint8Array[]> {
  const { session, context } = job
  // The series is the EthFS node's alone, and only for a call main made through `callInternal`: the group is browser-only, and this is the second lock.
  if (session.parties.caller !== ETHFS_PRINCIPAL || session.parties.internal !== true) throw fail('denied', 'this call is not allowed')
  mustBeWanted(context)
  if (!job.transactions.every(isMember)) return refused()
  const placed: PlacedTransaction[] = []
  try {
    const signed = await signPlaced(deps, job, placed)
    // A page that left, or a deadline that landed, while the key was used never reads the answer, so nobody will send what was signed.
    if (context.signal.aborted) for (const each of placed) each.unsigned()
    return signed
  } catch (error) {
    for (const each of placed) each.unsigned()
    throw error
  }
}

/** The series with a place taken for each member, which `placed` holds as they are taken so that the caller can let every one go when the series ends unsigned. */
async function signPlaced (deps: SignFlowDeps, job: PlanJob, placed: PlacedTransaction[]): Promise<Uint8Array[]> {
  const { session, context, crypto } = job
  const prepared = await prepareSeries({ session, context, crypto, transactions: job.transactions as readonly Record<string, PlainValue>[], place: job.place }, placed)
  if (!prepared.ok) return refused()
  const { members } = prepared
  mustBeWanted(context)
  const reading = readEthPlan(members.map(({ ready }) => ready.request.payload), session.text)
  if (reading === null) return refused()
  return await signShown(deps, job, members, placed, { reading, confirmLabel: 'Sign all' })
}

/** What the sheet of a series says beyond the reading of its members, and how the signatures are checked. */
export interface Shown {
  readonly reading: PlanReading
  readonly confirmLabel: string
  /** Rows the sheet adds after the reading's. */
  readonly rows?: readonly FactRow[]
  /** Judges the bytes signed for the member `at` before they are kept; false ends the signing with nothing sent. */
  readonly check?: SignJob['check']
}

/**
 * The sheet of `members`, drawn from the unsigned bytes of each under the totals of `shown.reading`, and what the Account does once the person confirmed: every member signed,
 * or none. The signed bytes are those of the members the sheet showed.
 */
export async function signShown (deps: SignFlowDeps, job: Pick<PlanJob, 'session' | 'context' | 'crypto'>, members: readonly Member[], placed: readonly PlacedTransaction[], shown: Shown): Promise<Uint8Array[]> {
  const { session, context, crypto } = job
  const { reading } = shown
  const origin = originOf(session.root)
  const screens = members.map(({ ready }) => screenPayload({ payloadType: ready.request.payloadType, payload: ready.request.payload, origin }))
  const risk = screens.reduce<ScreeningRisk>((worst, each) => RANK.indexOf(each.risk) > RANK.indexOf(worst) ? each.risk : worst, 'low')
  const last = screens[screens.length - 1]
  const operationScore = last === undefined ? 'not rated' : await rateOperation(last, deps.scoreOf, origin)
  mustBeWanted(context)
  const screened = [...new Set(screens.flatMap((each) => each.warnings))]
  const facts = withWarnings({ headline: reading.headline, rows: [...reading.rows, ...shown.rows ?? []], chips: reading.warnings.map((text) => ({ kind: 'caution' as const, text })) }, screened)
  const { spec, place } = await frame(deps, { session, context, code: CODE, verb: reading.verb, confirmLabel: shown.confirmLabel }, facts, risk, operationScore)

  return await confirmed(deps, {
    session,
    context,
    spec,
    place,
    entry: members.map(({ ready }) => ({ kind: 'sign' as const, operation: ready.request.payloadType, scheme: ready.request.scheme, path: ready.request.path, headline: reading.headline })),
    onConfirm: () => { for (const each of placed) each.confirmed() },
    act: signAll({ deps, session, context, crypto, members, placed, ...(shown.check === undefined ? {} : { check: shown.check }) })
  })
}
