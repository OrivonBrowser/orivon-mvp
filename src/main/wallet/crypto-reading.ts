// What the person is shown of a request on the one path of the crypto codes: the facts, the risk and the words are the Crypto's (`read`), drawn under its name; the scores are the
// ones of the subjects it named; the rows and cautions of the browser's own are what only the browser knows. A request the Crypto cannot read, or answers for in a way that breaks a
// rule, is said to be unreadable: a site's is asked at Severe, and one of the browser's own payments is not asked (`own-send-check.ts`).
import { countDeclaredCall } from '../diagnostics/declared-call-hook.js'
import { NOT_RATED } from '../../trust/operation-mix.js'
import type { CopyRead, OperationMix } from '../../trust/operation-mix.js'
import { addressOfCaip10, evmChainNumber } from '../../trust/operation-subject.js'
import type { SignRequest } from '../../wallet/account.js'
import type { AnsweredKey, CryptoFacts, CryptoIdentity } from '../../wallet/crypto.js'
import { riskLevelOf } from '../consent/risk-scale.js'
import { cleanLine } from '../shell/confirm-sheet/clean-line.js'
import { providerNameShown } from '../../trust/provider-name.js'
import type { ConfirmChip, ConfirmFacts, ConfirmRow, ReadBy } from '../shell/confirm-sheet/confirm-spec.js'
import { originOf } from './asking-place.js'
import { UNREADABLE_FACTS, withAsks, withCautions, withNotes, withRows, withSpenderNamed, withinRows } from './confirm-facts.js'
import type { About, CryptoClient, Reading, Told } from './crypto-client.js'
import { toldOf } from './crypto-told.js'
import type { Declared } from './crypto-told.js'
import { rateSubjects } from './operation-rating.js'
import type { PublishedAddresses } from './published-seat.js'
import { tellNamesChanged } from './name-change-forget.js'
import { providersOwnWords } from './provider-words.js'
import type { RequestReading, SignFlowDeps } from './sign-flow.js'
import { mustBeWanted } from './wallet-session.js'
import type { Session } from './wallet-session.js'

/** The tag a line of the log begins with. One in a Crypto's note is dropped, so its words never read as a line another part of the browser wrote. */
const TAG = /^\[[^\]]*\] */
/** A request with no risk of the Crypto's is asked at High. */
const UNSAID_RISK = 8
/** The longest the addresses published for a site are waited for. */
const PUBLISHED_WAIT_MS = 5_000

export interface ReadingSources {
  /** What installed name systems declare for the contracts a request names (`crypto-told.ts`); left out, none. */
  readonly declared?: (subjects: Reading['subjects'], caller: string) => readonly Declared[]
  /** The addresses this browser published for a site; left out, none is listed. */
  readonly published?: PublishedAddresses
}

export interface ReadingJob {
  readonly session: Session
  readonly context: { readonly signal: AbortSignal }
  readonly crypto: CryptoClient
  /** The very bytes the Account is asked to sign, and the keys it gave for them. */
  readonly request: SignRequest
  readonly keys: readonly AnsweredKey[]
  readonly about: About
  /** What the Crypto says the person is asked to do, drawn among its own words. */
  readonly asks?: string
  readonly rows?: readonly ConfirmRow[]
  readonly notes?: readonly ConfirmRow[]
  readonly cautions?: readonly string[]
}

export type CryptoRequestReading = RequestReading & {
  /** The names whose record the request changes. */
  readonly names: readonly string[]
  /** The words of the conditions the request was read with. */
  readonly conditions: readonly string[]
  /** What the Crypto was told beside the bytes, when it asked to be. */
  readonly told?: Told
  /** Nothing could be read of the request: the facts say so and are nobody's. */
  readonly unread?: true
}

/** The facts a Crypto answered, drawn as an integration's words: every row is the request's own and never the shell's, whatever its label says, and every chip is the Crypto's and never one of the browser's flags. */
const quoted = (facts: CryptoFacts): ConfirmFacts => ({
  headline: facts.headline,
  rows: facts.rows.map((row): ConfirmRow => ({ label: row.label, value: row.value, payload: true })),
  chips: facts.chips.map((chip): ConfirmChip => ({ kind: chip.kind, text: chip.text, quoted: true }))
})

/** Who read a request: the browser's own code under its row's name, or an integration under the name it gave itself, qualified when that name would pass for the browser's, with the level its row holds. */
function readByOf (deps: Pick<SignFlowDeps, 'levelOfRow'>, by: CryptoIdentity): ReadBy {
  return { name: by.browser ? by.name : providerNameShown(by.name, []), level: deps.levelOfRow?.(by.id) ?? null, quoted: !by.browser }
}

/** The same code at another address, as the Crypto proves it. */
export async function copyBy (crypto: Pick<CryptoClient, 'codeId'>, id: string): Promise<CopyRead> {
  const copy = await crypto.codeId(id)
  return copy === null ? { kind: 'none', why: 'not-proven' } : { kind: 'read', id: copy }
}

/** The score of each subject, with the Crypto's proof of the same code elsewhere where the browser's score lookup takes one. */
function scorerOf (deps: SignFlowDeps, job: ReadingJob): (id: string) => Promise<OperationMix> {
  const origin = originOf(job.session.root)
  return async (id) => {
    const { scoreSubject } = deps
    if (scoreSubject !== undefined) {
      return await scoreSubject(id, origin, async () => await copyBy(job.crypto, id))
    }
    const address = addressOfCaip10(id)
    const chainId = evmChainNumber(id.split(':').slice(1, 3).join(':'))
    return address === undefined || chainId === undefined ? NOT_RATED : await deps.scoreOf({ chainId, address }, origin)
  }
}

async function publishedFor (sources: ReadingSources, job: ReadingJob): Promise<readonly string[] | undefined> {
  if (sources.published === undefined) return undefined
  const { session, context } = job
  const signal = AbortSignal.any([context.signal, AbortSignal.timeout(PUBLISHED_WAIT_MS)])
  const late = new Promise<readonly string[]>((resolve) => { signal.addEventListener('abort', () => { resolve([]) }, { once: true }) })
  const asked = sources.published({ caller: session.root, origin: originOf(session.root), sender: session.parties.sender, ms: PUBLISHED_WAIT_MS, signal })
  return await Promise.race([asked.catch((): readonly string[] => []), late])
}

export async function readCryptoRequest (deps: SignFlowDeps, sources: ReadingSources, job: ReadingJob): Promise<CryptoRequestReading> {
  const { session, context, crypto, request, keys, about } = job
  const say = deps.say ?? ((line: string) => { console.warn(line) })
  const read = async (told: Told | null): Promise<Reading | null> => await crypto.read(request, keys, about, told)
  const shell = (facts: ConfirmFacts): ConfirmFacts => withNotes(withRows(withCautions(facts, job.cautions ?? []), job.rows ?? []), job.notes ?? [])

  let reading = await read(null)
  mustBeWanted(context)
  const subjects = reading?.subjects ?? []
  const rating = await rateSubjects(subjects, scorerOf(deps, job))
  mustBeWanted(context)
  let told: Told | null = null
  if (reading?.more === true) {
    const declared = sources.declared?.(subjects, session.parties.caller) ?? []
    told = toldOf(rating, declared, declared.length === 0 ? undefined : await publishedFor(sources, job))
    mustBeWanted(context)
    if (declared.length > 0) countDeclaredCall('told')
    reading = await read(told)
    mustBeWanted(context)
  }
  if (reading?.explained !== undefined && !providersOwnWords(told, reading.explained)) {
    crypto.strike('explained a call in words the provider it names did not give')
    reading = null
  }
  if (told !== null && told.declared.length > 0) countDeclaredCall(reading === null ? 'refused' : reading.names.length > 0 ? 'named' : 'unnamed')
  if (reading === null) return { facts: shell(UNREADABLE_FACTS), risk: 'severe', score: rating.score, names: [], conditions: [], unread: true }

  if (reading.note !== undefined) say(`[sheet-words] ${cleanLine(crypto.by.name, 60)}: ${cleanLine(reading.note, 80).replace(TAG, '')}`)
  if (rating.code !== undefined) say(`[sheet-words] ${rating.code === 'by-code' ? 'rated by its code' : `no code id: ${rating.code}`}`)
  const power = subjects.find((subject) => subject.role === 'power')
  return {
    facts: withinRows(shell(withAsks(withSpenderNamed(quoted(reading.facts), rating.spender, power === undefined ? undefined : addressOfCaip10(power.id)), job.asks))),
    readBy: readByOf(deps, { ...crypto.by, browser: false }),
    risk: riskLevelOf(reading.risk ?? UNSAID_RISK),
    score: rating.score,
    ...(reading.explained === undefined ? {} : { explained: reading.explained }),
    names: reading.names,
    conditions: reading.conditions,
    ...(told === null ? {} : { told })
  }
}

/** One request of several, read as a single one is: the reading, and for a request that changes names, what to run once it was signed. */
export const stepReader = (deps: SignFlowDeps, sources: ReadingSources) => async (job: ReadingJob): Promise<{ readonly reading: CryptoRequestReading, readonly signed?: () => void }> => {
  const reading = await readCryptoRequest(deps, sources, job)
  if (reading.names.length === 0) return { reading }
  return { reading, signed: () => { tellNamesChanged(deps.nameChanged, reading.names, async () => await job.crypto.landed(job.request)) } }
}
