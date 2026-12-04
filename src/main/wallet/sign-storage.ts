// ETH_0_1's `sendPlan`, up to the signatures: a plan of transactions that store data, signed after ONE confirmation for any caller that was given the `plan` group. The caller names
// the fields and nothing else (a destination, data and a gas limit: never a value, a nonce, a fee or a sender); each step is prepared in full before anyone is asked, and the
// sheet is drawn from the unsigned bytes of every step. The fence is what the plan signs, not who asks: the wallet refuses a plan unless its reading is storage alone (every step
// creates a data contract through the content-addressed factory or registers a file with the file store, on a chain that has them, and none sends a value), so a plan that
// carries one transfer or one unknown call asks the person nothing. What is signed is the bytes the sheet showed: a prepared payload that is not its step and a signed
// transaction that is not its payload, or was not signed by the address the sheet named, end the call with nothing sent. The signed bytes go to the record that sends them
// (`series-store.ts`); a call that ends before that, or fails, lets every place go.
import { fail } from '../../broker/errors.js'
import type { CryptoProvider, CryptoRefusal, PlainValue } from '../../wallet/crypto.js'
import { MAX_GAS } from '../../wallet/eth/eth-crypto.js'
import { readEthPlan } from '../../wallet/eth/plan-reading.js'
import { payloadMatches, signedMatches } from '../../wallet/eth/series-verify.js'
import { parseAddress, toChecksumAddress } from '../../wallet/sign-payloads/eth-address.js'
import type { ProviderContext } from '../standards/standard-router.js'
import type { SignFlowDeps } from './sign-flow.js'
import { prepareSeries, refused, signShown } from './sign-plan.js'
import type { PlanJob } from './sign-plan.js'
import type { PlacedTransaction } from './site-transaction.js'
import { mustBeWanted } from './wallet-session.js'
import type { Session } from './wallet-session.js'

/** Transactions one plan holds at most, and the data they carry in all: the arguments of a call are held to 1 MiB, with room for the fields around the data. */
export const MAX_PLAN_STEPS = 256
export const MAX_PLAN_DATA_BYTES = 960_000
const MAX_STEP_DATA_BYTES = 65_536
const MIN_GAS = 21_000

const ASK_FIELDS: ReadonlySet<string> = new Set(['chainId', 'steps'])
const STEP_FIELDS: ReadonlySet<string> = new Set(['to', 'data', 'gas'])

interface Step {
  readonly to: string
  readonly toBytes: Uint8Array
  readonly data: Uint8Array
  readonly gas: number
}

interface Ask {
  readonly chainId: number
  readonly steps: readonly Step[]
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Uint8Array)
const onlyFields = (value: Record<string, unknown>, allowed: ReadonlySet<string>): boolean => Object.keys(value).every((key) => allowed.has(key))

function stepOf (value: unknown): Step | null {
  if (!isRecord(value) || !onlyFields(value, STEP_FIELDS)) return null
  const to = parseAddress(value['to'])
  const { data, gas } = value
  if (to === null || (data !== undefined && !(data instanceof Uint8Array && data.length <= MAX_STEP_DATA_BYTES))) return null
  if (typeof gas !== 'number' || !Number.isSafeInteger(gas) || gas < MIN_GAS || gas > MAX_GAS) return null
  return { to: toChecksumAddress(to), toBytes: to, data: data ?? new Uint8Array(), gas }
}

/** The plan the caller asked for, or null when its shape is not one the wallet will build: another field, a bad address or gas, no step, too many, or more data than a plan carries. */
function askOf (ask: unknown): Ask | null {
  if (!isRecord(ask) || !onlyFields(ask, ASK_FIELDS)) return null
  const { chainId, steps } = ask
  if (typeof chainId !== 'number' || !Number.isSafeInteger(chainId) || chainId < 1) return null
  if (!Array.isArray(steps) || steps.length === 0 || steps.length > MAX_PLAN_STEPS) return null
  const read = steps.map(stepOf)
  if (read.some((step) => step === null)) return null
  const built = read as Step[]
  return built.reduce((sum, step) => sum + step.data.length, 0) > MAX_PLAN_DATA_BYTES ? null : { chainId, steps: built }
}

const tell = (deps: SignFlowDeps, line: string): void => { (deps.say ?? ((text) => { console.warn(text) }))(line) }

/** What a refusal of the Crypto is to the caller: its own arguments, or a source that cannot answer now. */
function refusalOf (reason: CryptoRefusal | 'not-placed'): never {
  if (reason === 'bad-arguments' || reason === 'unsupported-operation' || reason === 'sighash' || reason === 'not-placed') return refused()
  throw fail('unavailable', 'no provider can answer this call now')
}

/** What the sheet says of how the plan goes out: the person confirms the whole plan once, and the browser then sends it. */
const SENT = { label: 'Sent', value: 'By your browser, one after another, each when the one before is in a block' } as const

export interface StorageJob {
  readonly session: Session
  readonly context: ProviderContext
  readonly crypto: CryptoProvider
  /** The plan as the caller asked for it. */
  readonly ask: unknown
  readonly place: PlanJob['place']
}

/** A plan the person confirmed and the Account signed, whose places the caller still holds until the record that sends it has taken it over. */
export interface SignedPlan {
  readonly chainId: number
  readonly signer: string
  /** The nonce each transaction was signed at, in order. */
  readonly nonces: readonly number[]
  readonly bytes: readonly Uint8Array[]
  /** The address each transaction creates a data contract at, or null for one that creates none. */
  readonly pointers: readonly (string | null)[]
  readonly placed: readonly PlacedTransaction[]
}

/** The signed plan, once the person confirmed all of it. Nothing is signed for a call that ends first, and every place is let go when the plan is not signed. */
export async function signStoragePlan (deps: SignFlowDeps, job: StorageJob): Promise<SignedPlan> {
  const { session, context } = job
  // A plan is a caller's to ask: the browser's own callers never ask one. The provider checked it, and this is the second lock.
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

async function signPlaced (deps: SignFlowDeps, job: StorageJob, ask: Ask, placed: PlacedTransaction[]): Promise<Omit<SignedPlan, 'placed'>> {
  const { session, context, crypto } = job
  // Each transaction is built from the fields of its step alone: a nonce and the fees are the wallet's, and the chain is the one the caller named and the Crypto checks.
  const transactions = ask.steps.map((step): Record<string, PlainValue> => ({ to: step.to, gas: step.gas, chainId: ask.chainId, ...(step.data.length === 0 ? {} : { data: step.data }) }))
  const prepared = await prepareSeries({ session, context, crypto, transactions, place: job.place }, placed)
  if (!prepared.ok) return refusalOf(prepared.reason)
  const { members } = prepared
  mustBeWanted(context)

  const nonces = placed.map((each) => (each.args[0] as { readonly nonce: number }).nonce)
  for (const [at, { ready }] of members.entries()) {
    const step = ask.steps[at] as Step
    if (!payloadMatches(ready.request.payload, { to: step.toBytes, data: step.data, value: 0n, gas: BigInt(step.gas) }, nonces[at] as number, ask.chainId)) {
      tell(deps, `[wallet] a plan was refused: step ${String(at + 1)} was prepared with other fields than the caller asked for`)
      return refused()
    }
  }
  const reading = readEthPlan(members.map(({ ready }) => ready.request.payload), session.text)
  if (reading === null || !reading.storage) {
    tell(deps, '[wallet] a plan was refused before any sheet: it is not storage alone')
    return refused()
  }

  const bytes = await signShown(deps, { session, context, crypto }, members, placed, {
    reading,
    confirmLabel: 'Sign and send',
    rows: [SENT],
    check: async (at, raw) => {
      const same = await signedMatches(raw, (members[at] as (typeof members)[number]).ready.request.payload, session.text)
      if (!same) tell(deps, `[wallet] a plan was not sent: step ${String(at + 1)} was signed as another transaction than the one shown`)
      return same
    }
  })
  return { chainId: ask.chainId, signer: session.text, nonces, bytes, pointers: reading.pointers }
}
