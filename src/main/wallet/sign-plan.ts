// ETH_0_1's `signTransactions`: a series of transactions the browser's own EthFS node planned, signed after ONE confirmation. The sheet is the
// ordinary one with the series' facts: they are read from the unsigned bytes of every member (`readEthPlan`), the members are prepared in full
// before the person is asked, and what is signed afterwards is those bytes and no others. A member the sheet did not show cannot be signed,
// and a series that changes asks again, because a new call prepares and shows its own.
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
  /** The reads the Crypto prepares with, `memoized`. */
  readonly net: EthNetCall
  /** The members as the module shaped them: to, data, value, gas and chainId. */
  readonly transactions: readonly unknown[]
}

type Prepared = { readonly operation: { readonly name: string, readonly args: readonly PlainValue[] }, readonly ready: PreparedOperation & { readonly ok: true } }

const refused = (): never => { throw fail('invalid', 'the request was refused') }

/** The signed transactions of the series, in its order, once the person confirmed all of it. */
export async function signPlan (deps: SignFlowDeps, job: PlanJob): Promise<Uint8Array[]> {
  const { session, context, crypto, net } = job
  // The series is the EthFS node's alone, and only for a call main made through `callInternal`: the group is browser-only, and this is the second lock.
  if (session.parties.caller !== ETHFS_PRINCIPAL || session.parties.internal !== true) throw fail('denied', 'this call is not allowed')
  const next = await net('getTransactionCount', [session.text, 'latest'])
  if (typeof next !== 'number' || !Number.isSafeInteger(next) || next < 0) throw fail('unavailable', 'no provider can answer this call now')
  mustBeWanted(context)

  const members: Prepared[] = []
  for (const [at, member] of job.transactions.entries()) {
    if (typeof member !== 'object' || member === null || Array.isArray(member)) return refused()
    const operation = { name: 'signTransaction', args: [{ ...(member as Record<string, PlainValue>), nonce: next + at }] as readonly PlainValue[] }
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
      for (const { operation, ready } of members) {
        mustBeWanted(context)
        const done = await session.account.accountOperate(session.address.accountId, ready.request, { serving: context })
        if (!done.ok) return done
        const finished = await crypto.finish(operation, ready.carry, done.signature)
        if (!finished.ok || !(finished.result instanceof Uint8Array)) return { ok: false, reason: 'failed' }
        signed.push(finished.result)
      }
      return { ok: true, value: signed }
    }
  })
}
