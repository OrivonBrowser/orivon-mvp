// ETH_0_1's `signTransactions`: a series of transactions the browser's own EthFS node planned, signed after ONE confirmation. The sheet is the
// ordinary one with the series' facts: they are read from the unsigned bytes of every member (`readEthPlan`), the members are prepared in full
// before the person is asked, and what is signed afterwards is those bytes and no others. A member the sheet did not show cannot be signed,
// and a series that changes asks again, because a new call prepares and shows its own. The members' nonces are taken through the door a site's own
// transaction takes its nonce through (`site-transaction.ts`): the first after the payments of the address, the others in a row behind it, and every one stays
// held until the EthFS node tells how its send ended, so no payment is signed at a nonce of the series and the series is never signed at a payment's.
import { fail } from '../../broker/errors.js'
import { ETHFS_PRINCIPAL } from '../../broker/policy/principal.js'
import type { CryptoProvider, PlainValue, PreparedOperation } from '../../wallet/crypto.js'
import type { EthNetCall } from '../../wallet/eth/eth-crypto.js'
import { readEthPlan } from '../../wallet/eth/plan-reading.js'
import { screenPayload } from '../../wallet/policy/sign-screening.js'
import type { ScreeningRisk } from '../../wallet/policy/sign-screening.js'
import type { ProviderContext } from '../standards/standard-router.js'
import { originOf } from './asking-place.js'
import { withWarnings } from './confirm-facts.js'
import { rateOperation } from './operation-rating.js'
import { confirmed, frame } from './sign-flow.js'
import type { SignFlowDeps } from './sign-flow.js'
import type { PlacedTransaction } from './site-transaction.js'
import { mustBeWanted } from './wallet-session.js'
import type { Session } from './wallet-session.js'

const CODE = 'ETH_0_1'
const RANK: readonly ScreeningRisk[] = ['low', 'medium', 'high', 'severe']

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

type Prepared = { readonly operation: { readonly name: string, readonly args: readonly PlainValue[] }, readonly ready: PreparedOperation & { readonly ok: true } }

const refused = (): never => { throw fail('invalid', 'the request was refused') }

const isMember = (member: unknown): member is Record<string, PlainValue> => typeof member === 'object' && member !== null && !Array.isArray(member)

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
  const members: Prepared[] = []
  let first = 0
  for (const [at, member] of (job.transactions as readonly Record<string, PlainValue>[]).entries()) {
    const taken = await job.place(at === 0 ? [member] : [{ ...member, nonce: first + at }])
    if (taken === undefined) return refused()
    placed.push(taken)
    const nonce = (taken.args[0] as { readonly nonce: number }).nonce
    if (at === 0) first = nonce
    // A series replaces nothing: a nonce that an earlier transaction of the address, not in a block yet, already uses is one it waits for.
    else if (taken.replaces) throw fail('limit', 'an earlier transaction from this address has not gone through yet')
    const operation = { name: 'signTransaction', args: [{ ...member, nonce }] as readonly PlainValue[] }
    const ready = await crypto.prepare(operation, session.source)
    if (!ready.ok) return refused()
    members.push({ operation, ready })
  }
  mustBeWanted(context)

  const payloads = members.map(({ ready }) => ready.request.payload)
  const reading = readEthPlan(payloads, session.text)
  if (reading === null) return refused()
  const origin = originOf(session.root)
  const screens = members.map(({ ready }) => screenPayload({ payloadType: ready.request.payloadType, payload: ready.request.payload, origin }))
  const risk = screens.reduce<ScreeningRisk>((worst, each) => RANK.indexOf(each.risk) > RANK.indexOf(worst) ? each.risk : worst, 'low')
  const last = screens[screens.length - 1]
  const operationScore = last === undefined ? 'not rated' : await rateOperation(last, deps.scoreOf, origin)
  mustBeWanted(context)
  const screened = [...new Set(screens.flatMap((each) => each.warnings))]
  const facts = withWarnings({ headline: reading.headline, rows: reading.rows, chips: reading.warnings.map((text) => ({ kind: 'caution' as const, text })) }, screened)
  const { spec, place } = await frame(deps, { session, context, code: CODE, verb: reading.verb, confirmLabel: 'Sign all' }, facts, risk, operationScore)

  return await confirmed(deps, {
    session,
    context,
    spec,
    place,
    entry: members.map(({ ready }) => ({ kind: 'sign' as const, operation: ready.request.payloadType, scheme: ready.request.scheme, path: ready.request.path, headline: reading.headline })),
    act: async () => {
      const signed: Uint8Array[] = []
      for (const [at, { operation, ready }] of members.entries()) {
        mustBeWanted(context)
        const done = await session.account.accountOperate(session.address.accountId, ready.request, { serving: context })
        if (!done.ok) return done
        const finished = await crypto.finish(operation, ready.carry, done.signature)
        if (!finished.ok || !(finished.result instanceof Uint8Array)) return { ok: false, reason: 'failed' }
        signed.push(finished.result)
        placed[at]?.signed(finished.result)
      }
      return { ok: true, value: signed }
    }
  })
}
