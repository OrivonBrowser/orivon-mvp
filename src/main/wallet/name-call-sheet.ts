// What the sign flow does with a call to a contract a name system declared: asks the node for the code and for what the call changes while the
// providers are asked about the contract, reads the declaration only when every provider the person uses confirms it and the code is the code that
// was checked, and writes one line of the log for the sheet. A call it does not read is the unknown call it is without a declaration.
import { shortName } from '../../trust/mix-words.js'
import { countNameChange, countNameJudgement } from '../diagnostics/name-change-hook.js'
import type { NameChangeOutcome, NameJudgementWord } from '../diagnostics/name-change-hook.js'
import { confirmedBy } from '../../trust/operation-mix.js'
import type { Screening } from '../../wallet/policy/sign-screening.js'
import { INHERITED_WORDS, MAYBE_INHERITED_WORDS, NAME_CALL_CODE_CHANGED } from '../../wallet/eth/decoders/name-calls.js'
import type { NameCallContext } from '../../wallet/eth/decoders/name-calls.js'
import type { ConfirmChip, ConfirmFacts, ConfirmRow } from '../shell/confirm-sheet/confirm-spec.js'
import { originOf } from './asking-place.js'
import type { NameCallCandidate, NameCallChain, NameCallNotRead, NameCallStart } from './name-call-context.js'
import { rateOperationFully } from './operation-rating.js'
import type { Rating, ScoreOf } from './operation-rating.js'
import type { Session } from './wallet-session.js'

/** What the shell says of a described call, beside the facts the bytes state. */
export const DESCRIBED_BY = 'Described by'
/** The label of the line that holds the answering integration's word on a name's other records. */
export const OTHER_RECORDS_LABEL = 'Other records'
/** A provider's name is cut here so that a few of them and the integration's fit one line. */
const PROVIDER_NAME_CHARS = 24
const LOG_TAG = '[wallet] name call'

export interface NamedCall {
  /** What the providers say of the contract: the sign flow rates the request by it, and the confirmation is read from it. */
  readonly rating: Rating
  /** What the sheet's reader is given: set only when every provider confirmed the declaration and the node showed the code is the one it was checked against. */
  readonly nameCall?: NameCallContext
  /** Whether the reader words the call, so that the sheet keeps its headline when a provider also explains the function. */
  readonly used: boolean
  /** Whether the contract's code is not the code the providers confirmed the declaration of: the sheet says so as a danger. */
  readonly changed: boolean
  /** The shell's own row naming who described the call and who checked it. */
  readonly rows: readonly ConfirmRow[]
  /** Lines the answering integration said of the call, drawn in the request's box under its name and never as a fact the browser read. */
  readonly notes?: readonly ConfirmRow[]
}

/** What the integration said of the name's other records, as a line of its own: nothing when it said the name has records of its own or said nothing, the cautious words when it said it does not know. */
function otherRecordsNote (candidate: NameCallCandidate): ConfirmRow | undefined {
  if (candidate.shape !== 'set-record' || candidate.otherRecords === 'set' || candidate.otherRecords === undefined) return undefined
  return { label: OTHER_RECORDS_LABEL, value: candidate.otherRecords === 'inherited' ? INHERITED_WORDS : MAYBE_INHERITED_WORDS }
}

/** The browser's own line, outside what any integration said, for a call that changes a record when the integration that made it said nothing of the name's other records: the cautious words. */
const unsaidRecordsRow = (candidate: NameCallCandidate): readonly ConfirmRow[] =>
  candidate.shape === 'set-record' && candidate.otherRecords === undefined ? [{ label: OTHER_RECORDS_LABEL, value: MAYBE_INHERITED_WORDS }] : []

export interface NamedCallInput {
  readonly start: NameCallStart
  readonly screening: Pick<Screening, 'contract' | 'power'>
  readonly scoreOf: ScoreOf
  readonly session: Pick<Session, 'root'> & { readonly parties?: Pick<Session['parties'], 'sender'> }
  readonly context: { readonly signal: AbortSignal, readonly deadlineAt: number }
  readonly say: (line: string) => void
  readonly now: () => number
}

/** The log line and the report's counts for a call that is drawn as the unknown call it is: how its reading ended, and why. */
function notRead (say: NamedCallInput['say'], why: NameCallNotRead, outcome: NameChangeOutcome): void {
  say(`${LOG_TAG} not read: ${why}`)
  countNameChange(outcome)
  countNameJudgement('unread', why)
}

/** Which words say how the answer to the declared read stands: no read declared, none made, or made and proven or not. */
function readWord (chain: Extract<NameCallChain, { readonly kind: 'read' }>): NameJudgementWord<'now'> {
  const answer = chain.now ?? chain.nameOf
  if (answer === undefined) return 'none'
  return answer === 'unread' ? 'unread' : answer.proven && chain.code === 'proven' ? 'proven' : 'unproven'
}

function contextOf (candidate: NameCallCandidate, providers: readonly string[], chain: NameCallChain): NameCallContext {
  const base = { entry: candidate.entry, siblings: candidate.siblings, integration: candidate.integration, providers, signer: candidate.signer, ...(candidate.names === undefined || candidate.names.length === 0 ? {} : { names: candidate.names }) }
  if (chain.kind === 'read') return { ...base, code: chain.code, ...(chain.now === undefined ? {} : { now: chain.now }), ...(chain.nameOf === undefined ? {} : { nameOf: chain.nameOf }), ...(chain.published === undefined ? {} : { published: chain.published }) }
  return { ...base, code: 'changed' }
}

/**
 * The rating of the request and, when the call is a declared one the providers confirm, what the reader of the sheet reads it by. The node is asked
 * at the same time as the providers, and its answer is dropped as soon as the providers do not confirm. Undefined for a call that is not read for
 * a reason known before anyone is asked (it is logged); the rating is then the sign flow's own.
 */
export async function readNamedCall (input: NamedCallInput): Promise<NamedCall | undefined> {
  const { start, say, context } = input
  if (start.kind === 'not-read') {
    notRead(say, start.why, 'not-read')
    return undefined
  }
  const { candidate } = start
  const origin = originOf(input.session.root)
  const control = new AbortController()
  const stop = (): void => { control.abort() }
  context.signal.addEventListener('abort', stop, { once: true })
  try {
    const reading = candidate.read({ origin, root: input.session.root, sender: input.session.parties?.sender, signal: control.signal, deadlineMs: context.deadlineAt - input.now() })
    const rating = await rateOperationFully(input.screening, input.scoreOf, origin)
    const confirmation = confirmedBy(candidate.hash, rating.providers)
    if (confirmation.kind === 'dormant') {
      control.abort()
      await reading
      notRead(say, confirmation.why, 'dormant')
      return { rating, used: false, changed: false, rows: [] }
    }
    const chain = await reading
    if (chain.kind === 'unread') {
      notRead(say, 'code-unread', 'unread')
      return { rating, used: false, changed: false, rows: [] }
    }
    const providers = confirmation.by.map((name) => shortName(name, PROVIDER_NAME_CHARS))
    const nameCall = contextOf(candidate, providers, chain)
    if (chain.kind === 'changed') {
      notRead(say, chain.why, 'changed')
      return { rating, nameCall, used: false, changed: true, rows: [] }
    }
    if (!candidate.reads(nameCall)) {
      notRead(say, 'name-unreadable', 'not-read')
      return { rating, used: false, changed: false, rows: [] }
    }
    say(`${LOG_TAG} ${candidate.shape} by ${candidate.integrationId}: now ${readWord(chain)}, code ${chain.code}`)
    countNameChange('read')
    countNameJudgement('now', readWord(chain))
    if (candidate.shape === 'set-record') countNameJudgement('records', candidate.otherRecords ?? 'unknown')
    const note = otherRecordsNote(candidate)
    return { rating, nameCall, used: true, changed: false, rows: [{ label: DESCRIBED_BY, value: `${candidate.integration}, checked by ${providers.join(', ')}` }, ...unsaidRecordsRow(candidate)], ...(note === undefined ? {} : { notes: [note] }) }
  } finally {
    context.signal.removeEventListener('abort', stop)
    // Whatever way this ends, the node is asked no more for a sheet that is drawn or gone.
    control.abort()
  }
}

/** The facts with the reader's caution about a changed contract drawn as a danger: the code that was checked is not the code the call would run. Only the browser's own chip is raised: a chip of an installed Crypto that spells the same words stays its words. */
export function withChangedCodeDanger (facts: ConfirmFacts): ConfirmFacts {
  const danger: ConfirmChip = { kind: 'danger', text: NAME_CALL_CODE_CHANGED }
  const raised = (chip: ConfirmChip): boolean => chip.quoted !== true && chip.text === NAME_CALL_CODE_CHANGED
  return facts.chips.some(raised) ? { ...facts, chips: [danger, ...facts.chips.filter((chip) => !raised(chip))] } : facts
}
