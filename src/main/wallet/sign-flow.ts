// The part of a signature or a private-message call after the request is prepared and before the Crypto finishes it:
// read what it says, rate it, ask the person on the right tab, and only on Confirm, for a call somebody still waits on,
// let the Account use the key and write that it did. The facts are what the Crypto that prepared the request reads of it
// (`CryptoProvider.read`), shown under its name, and the rating and the shell's own lines are read from the bytes the Account will
// hash and from nothing a page said. Nothing is signed for an answer that came after the call ended.
import { fail } from '../../broker/errors.js'
import { PAYMENTS_PRINCIPAL, WALLET_SERVED_INTERNALS } from '../../broker/policy/principal.js'
import type { AccountRefusal, CipherRequest, CipherResult, SignRequest } from '../../wallet/account.js'
import { answeredKeysOf } from '../../wallet/answer-check.js'
import type { BtcDecoderContext } from '../../wallet/btc/btc-decoder.js'
import type { CryptoFacts, CryptoIdentity, CryptoProvider, PlainValue, ReadHints } from '../../wallet/crypto.js'
import type { EthDecoderContext } from '../../wallet/eth/eth-decoder.js'
import { screenPayload } from '../../wallet/policy/sign-screening.js'
import type { SigningLogEntry } from '../../wallet/signing-log-entry.js'
import { riskLevelOf } from '../consent/risk-scale.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import type { AnchoredConfirmation, AskAnchored } from '../shell/confirm-sheet/confirm-anchor.js'
import type { Confirmation } from '../shell/confirm-sheet/ask-confirmation.js'
import type { OpenForContents } from '../shell/confirm-sheet/confirm-for-contents.js'
import type { ConfirmBody, ConfirmChip, ConfirmExplained, ConfirmFacts, ConfirmRow, ConfirmSpec, OperationScore, ReadBy } from '../shell/confirm-sheet/confirm-spec.js'
import { providerNameShown } from '../../trust/provider-name.js'
import type { ScoreLevel } from '../../trust/website-level.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { entryCanonicalPath } from '../../loader/fetch/bundle.js'
import type { ProviderContext } from '../standards/standard-router.js'
import { pinKeysFor } from './answer-finish.js'
import type { Finish, Judged } from './answer-finish.js'
import { askingFor, originOf, placeOf } from './asking-place.js'
import type { Place, PlaceDeps, SiteScore } from './asking-place.js'
import { factsFromLine, UNREADABLE_FACTS, withCautions, withNotes, withRows, withSpenderNamed, withWarnings } from './confirm-facts.js'
import type { FactsStyle } from './confirm-facts.js'
import { applyWords, readCall, sayWords } from './explained-sheet.js'
import { readNamedCall, withChangedCodeDanger } from './name-call-sheet.js'
import { rateOperationFully } from './operation-rating.js'
import type { ScoreOf } from './operation-rating.js'
import type { DecodeRequest } from './wallet-decode.js'
import type { NameCallStart } from './name-call-context.js'
import { heldKeyState, mustBeWanted } from './wallet-session.js'
import type { Session } from './wallet-session.js'

/** What the `encrypt` group of the NOSTR_0_1 module is rated at (`risk: 8`), which is also its confirmation's level. */
export const CIPHER_RISK = riskLevelOf(8)

export interface SignFlowDeps {
  readonly decode: DecodeRequest
  readonly scoreOf: ScoreOf
  readonly places: PlaceDeps
  readonly openForContents: OpenForContents
  readonly askAnchored: AskAnchored
  readonly siteScore: (contents: unknown, origin: string) => Promise<SiteScore>
  /** The registry row of an Account provider, whose panel the sheet may draw. */
  readonly entryOf: (entryId: string) => IntegrationEntry | undefined
  /** The level the person's score providers give the row `entryId` of a Crypto, or null when it has none; asked for the line that names who read a request. Left out, every Crypto reads "not rated". */
  readonly levelOfRow?: (entryId: string) => ScoreLevel | null
  readonly log: { append: (entry: SigningLogEntry) => boolean }
  /** Counts a lie against the installed Account of the registry row `entryId`, in the fixed words `reason`; the built-in Account has no one to count it against. */
  readonly strike: (entryId: string, reason: string) => void
  /** Writes a line to the main log, which a report carries; the console's warning when left out. */
  readonly say?: (line: string) => void
  /**
   * Told the names a declared name call carries once the person confirmed it and the Account signed it, so what the browser kept of each name (its cached walk and the mount of its site) is dropped and
   * the next load reads the new record. Left out, nothing is dropped.
   */
  readonly nameChanged?: (names: readonly string[]) => void
  readonly now: () => number
}

/** The last question a send asks before its key is used: the words the sheet shows when the call must stop, or nothing when it may go on. */
export type Recheck = (signal: AbortSignal) => Promise<string | undefined>

export interface Common {
  readonly session: Session
  readonly context: ProviderContext
  readonly code: string
  /** What the person is asked to do, finishing "asks you to". */
  readonly verb: string
  readonly confirmLabel?: string
}

export interface SignJob extends Common {
  readonly request: SignRequest
  /**
   * The Crypto that prepared `request`, which reads it for the sheet and is named as its reader. Left out for a request no Crypto of the wallet made: its facts are the browser's own
   * decoder's and no reader is named.
   */
  readonly crypto?: Pick<CryptoProvider, 'read' | 'by'>
  /** Judges what the Account answered while the sheet is still open: the wallet's check of the payload type, then the Crypto's finish. */
  readonly finish: Finish
  readonly style: FactsStyle
  /** What only the wallet knows about a Bitcoin payment. */
  readonly btc?: BtcDecoderContext
  /** What only the wallet knows about an Ethereum request: the name a resolver call changes. */
  readonly eth?: EthDecoderContext
  /** A call to a contract a name system's integration declared, found in the bytes being signed. */
  readonly nameCall?: NameCallStart
  /** The facts shown when the code's decoder gives none, in place of the wallet's own: a code the wallet does not read at all words its own refusal to. */
  readonly unreadable?: ConfirmFacts
  /** Rows the shell itself adds about the request, such as where it stands among the transactions of its address; drawn as the shell's, not as the request's. */
  readonly rows?: readonly ConfirmRow[]
  /** Words that came with the request and are no part of its bytes (a payment link's label), drawn after the facts as the request's own. */
  readonly notes?: readonly ConfirmRow[]
  /** Cautions the shell adds, drawn as caution chips after any danger chip: what only the shell knows and the bytes do not say. */
  readonly cautions?: readonly string[]
  /** Asked after the person's last Confirm and the key check, and before the key is used; words from it stop the call, `denied`. */
  readonly recheck?: Recheck
  /** What the sheet says while `recheck` runs; the wording of `READING_AGAIN` when left out. */
  readonly rechecking?: string
  /** Whether the send this signature is for is still the one the wallet holds; asked after `recheck`, and the call ends `denied` once it is not. */
  readonly stillHeld?: () => boolean
  /** Told once the person confirmed, before anything is asked of the Account: from then on the request waits for the Account, not for the person. */
  readonly onConfirm?: () => void
}

export interface CipherJob extends Common {
  readonly request: CipherRequest
  /** The facts of the call, from the Nostr decoder's own reading of it. */
  readonly factsPayload: Uint8Array
}

type Sheet = Confirmation | AnchoredConfirmation

type LogHeader = Pick<SigningLogEntry, 'kind' | 'operation' | 'scheme' | 'path' | 'headline'>

/** A place the person can be asked at. */
export type AskPlace = Exclude<Place, { readonly kind: 'none' }>

/** The panel of the Account that will answer, when its row declared one, at the path the host serves it from; every other participant has the shell's own body. */
export function bodyOf (entry: IntegrationEntry | undefined): ConfirmBody {
  const declaration = entry?.declaration
  const panel = declaration !== undefined && 'panel' in declaration ? declaration.panel : undefined
  const path = entry?.type === 'account' && entry.origin !== undefined && panel !== undefined ? entryCanonicalPath(entry.origin, panel) : null
  return entry?.origin !== undefined && path !== null ? { kind: 'integration', origin: entry.origin, path } : { kind: 'shell' }
}

const refusalWords = (reason: AccountRefusal): string => {
  if (reason === 'bad-signature') return 'Your account returned a signature that does not match its key.'
  if (reason === 'needs-setup') return 'This Account needs setup before it can sign. Open the Integrations page and read the row of the Account to see why.'
  return `The account could not complete this request (${reason}).`
}

export interface Work<T> {
  readonly session: Session
  readonly context: ProviderContext
  readonly spec: ConfirmSpec
  readonly place: AskPlace
  /** What the signing log records on success, rejection or failure: one line, or one for each signature a single confirmation covers. */
  readonly entry: LogHeader | readonly LogHeader[]
  /**
   * What the Account does once the person confirmed. `signal` fires when the work is no longer wanted: the call ended, the person pressed Cancel on the
   * sheet, or the page left. An answer that comes after it is dropped, so `act` returns `CUT_SHORT` for one instead of judging it.
   */
  readonly act: (signal: AbortSignal) => Promise<{ readonly ok: true, readonly value: T } | Failed>
  /** Asked once after Confirm and the key check, before `act`. */
  readonly recheck?: Recheck
  /** What the sheet says while `recheck` runs. */
  readonly rechecking?: string
  /** Asked after `recheck` (or on its own when there is none), before `act`: false ends the call `denied`. */
  readonly stillHeld?: () => boolean
  /** Told once, as soon as the person confirmed: the request waits for the Account from then on, not for the person. */
  readonly onConfirm?: () => void
}

/** What an answer that ended the work is: the refusal the person is told, and for an answer the wallet's check refused the fixed word of that check, which only the log and the report carry. */
export interface Failed {
  readonly ok: false
  readonly reason: AccountRefusal
  readonly why?: string
}

/** What `act` returns for an answer that came after the work was cut short: never judged, never passed on, never counted against the Account. */
export const CUT_SHORT = { ok: false, reason: 'rejected' } as const satisfies { readonly ok: false, readonly reason: AccountRefusal }

const RECHECK_FAILED = 'Orivon could not check this send again, so nothing was sent. Try again.'
const RECHECK_THREW = 'wallet: the check that reads a send\'s name again failed, so the send was not signed'
const SEND_ENDED = 'This send ended before it was signed, so nothing was sent. Start it again.'
const SEND_ENDED_LINE = 'wallet: a send the person confirmed had ended before its signature, so it was not signed'
/** What the sheet says by default while a send's name is read again, which can take as long as a lookup. */
export const READING_AGAIN = 'Reading the name again...'

const BAD_ANSWER_LINE = 'wallet: an Account answered a signature that is not one of its payload type or does not match its key, so nothing was signed'
const UNJUDGED_LINE = 'wallet: an answer was not judged because the request could not be, so it was refused, nothing was signed and no Account was counted against'
const BAD_ANSWER_STRIKE = 'answered a signature that does not match its key'
const REFUSED_ANSWER_LINE = 'wallet: a Crypto refused an answer that passed the wallet\'s check, so nothing was signed'
const UNCHECKED_LINE = 'wallet: the wallet has no check for the payload type of a request, so its answer was refused and nothing was signed'

const saying = (deps: Pick<SignFlowDeps, 'say'>): ((line: string) => void) => deps.say ?? ((line) => { console.warn(line) })

/**
 * What the sheet waits on once the Account answered: the answer's result, or the words for the party that was wrong. An answer the wallet's check judged and refused is the Account's lie, so it
 * is a strike on the Account that answered, whichever it is, and a `bad-signature` refusal, which `confirmed` shows, logs and notes as it does the one an installed Account's proxy gives to an
 * answer that is no signature of the shape the standard allows. A request the check could not judge says nothing of the answer, so it shows the generic words, leaves a note and a line naming the
 * check's reason, and strikes nothing. A Crypto's own refusal of an answer that passed is the Crypto's, and strikes nothing, and neither does an answer to a payload type the wallet has no check
 * for, which is refused whoever gave it.
 */
export function answered (deps: Pick<SignFlowDeps, 'say' | 'strike'>, session: Pick<Session, 'address'>, judged: Judged): { readonly ok: true, readonly value: PlainValue } | Failed {
  if (judged.ok) return { ok: true, value: judged.value }
  if (judged.fault === 'unchecked') {
    saying(deps)(UNCHECKED_LINE)
    noteProblem({ area: 'wallet', summary: refusalWords('failed'), code: 'unchecked-payload-type', detail: 'the wallet has no check for the payload type of a request' })
    return { ok: false, reason: 'failed' }
  }
  if (judged.fault === 'request') {
    saying(deps)(`${UNJUDGED_LINE} (${judged.reason})`)
    noteProblem({ area: 'wallet', summary: refusalWords('failed'), code: 'request-not-judged', detail: `the wallet could not judge the request an answer was for, so it refused the answer and counted it against nobody: ${judged.reason}` })
    return { ok: false, reason: 'failed' }
  }
  if (judged.fault === 'crypto') {
    saying(deps)(REFUSED_ANSWER_LINE)
    noteProblem({ area: 'wallet', summary: refusalWords('failed'), code: 'crypto-refused-answer', detail: 'a Crypto refused an answer that passed the wallet\'s check' })
    return { ok: false, reason: 'failed' }
  }
  deps.strike(session.address.accountEntryId, BAD_ANSWER_STRIKE)
  return { ok: false, reason: 'bad-signature', why: judged.reason }
}

const ENDED = Symbol('the call ended')

/**
 * What `recheck` says, a failure of the question itself being words as well. The call ending ends the wait, so a recheck that ignores its signal
 * cannot keep the call, and the entry of the send it holds, alive; a call that ended meanwhile signs nothing.
 */
async function askedAgain (deps: Pick<SignFlowDeps, 'say'>, recheck: Recheck, signal: AbortSignal, context: ProviderContext): Promise<string | undefined> {
  const ended = new Promise<typeof ENDED>((resolve) => {
    if (signal.aborted) resolve(ENDED)
    else signal.addEventListener('abort', () => { resolve(ENDED) }, { once: true })
  })
  let words: string | undefined
  try {
    const answer = await Promise.race([recheck(signal), ended])
    words = answer === ENDED ? undefined : answer
  } catch {
    saying(deps)(RECHECK_THREW)
    words = RECHECK_FAILED
  }
  mustBeWanted(context)
  return words
}

/** Asks, and acts on Confirm alone, as long as the call is still wanted at each step. */
export async function confirmed<T> (deps: SignFlowDeps, work: Work<T>): Promise<T> {
  const { session, context, place } = work
  const sheet: Sheet = place.kind === 'tab'
    ? deps.openForContents(place.contents, work.spec, { signal: context.signal, cancellable: true, ...(session.parties.caller === PAYMENTS_PRINCIPAL && session.parties.internal === true ? { ofPayment: true as const } : {}) })
    : deps.askAnchored(work.spec, place.payment === true ? { kind: 'internal' } : { kind: 'integration', principal: place.principal }, { cancellable: true })
  // An anchored sheet takes no signal: the call ending closes it.
  const end = (): void => { sheet.finish() }
  context.signal.addEventListener('abort', end, { once: true })
  const headers: readonly LogHeader[] = 'kind' in work.entry ? [work.entry] : work.entry
  const record = (outcome: SigningLogEntry['outcome']): void => {
    for (const header of headers) {
      deps.log.append({ ...header, at: deps.now(), principal: WALLET_SERVED_INTERNALS.includes(session.principal) ? session.root : session.principal, accountEntryId: session.address.accountEntryId, accountId: session.address.accountId, outcome })
    }
  }
  // What ends the work after Confirm: the call ending, the person's Cancel, or the page leaving. Each says the same to the Account (its signal) and to the page (the refusal that fits).
  const working = new AbortController()
  let interruption: 'cancel' | 'gone' | undefined
  /** The call has an answer: a Cancel that comes after it is no Cancel. */
  let over = false
  let verdict: Error | undefined
  const endOfWork = (): Error => {
    if (verdict !== undefined) return verdict
    if (context.signal.aborted) verdict = fail('closed', 'the call is no longer wanted')
    else if (interruption === 'cancel') {
      // The person's Cancel is a refusal like Reject, and the one line the log holds for it, whatever the Account answers later.
      record('rejected')
      verdict = fail('denied', 'this call is not allowed')
    } else verdict = fail('closed', 'the page that asked has left')
    return verdict
  }
  // A line the log cannot take is the call's failure: thrown inside a listener it would be an error nobody catches.
  const stopped = new Promise<never>((_resolve, reject) => { working.signal.addEventListener('abort', () => { try { reject(endOfWork()) } catch (error) { reject(error) } }, { once: true }) })
  stopped.catch(() => {})
  // Whatever the Account is still asked for this call (its key before the signature, a key an answer is checked against) ends with the work, not later.
  working.signal.addEventListener('abort', () => { session.stop?.() }, { once: true })
  /** Throws when the person cut the work short or the page left; the call ending has its own checks, which are where they always were. */
  const uncut = (): void => { if (working.signal.aborted) throw endOfWork() }
  try {
    const answer = await sheet.answer
    if (answer === 'unavailable') throw fail('unavailable', 'no provider can answer this call now')
    if (answer === 'reject') {
      if (!context.signal.aborted) record('rejected')
      throw fail('denied', 'this call is not allowed')
    }
    if (answer !== 'confirm') throw fail('closed', 'the call is no longer wanted')
    mustBeWanted(context)
    work.onConfirm?.()
    void sheet.interrupted?.then((by) => {
      if (over) return
      interruption ??= by
      working.abort()
    }).catch((error: unknown) => { console.error('[wallet] the sheet\'s interruption could not end the work:', error) })
    const afterConfirm = async (): Promise<T> => {
      uncut()
      if (place.kind === 'tab' && !place.stillOn()) throw fail('closed', 'the page that asked has left')
      const held = await heldKeyState(session)
      uncut()
      if (held === 'needs-setup') {
        await sheet.failed(refusalWords('needs-setup'))
        throw fail('unavailable', 'no provider can answer this call now')
      }
      if (held !== 'same') throw fail('unavailable', 'no provider can answer this call now')
      let words: string | undefined
      if (work.recheck !== undefined) {
        sheet.note?.(work.rechecking ?? READING_AGAIN)
        words = await askedAgain(deps, work.recheck, AbortSignal.any([context.signal, working.signal]), context)
        uncut()
        // The lookup can take a while: the page that asked is looked at again before anything it answers is used.
        if (place.kind === 'tab' && !place.stillOn()) throw fail('closed', 'the page that asked has left')
      }
      if (words !== undefined) {
        record('failed')
        await sheet.failed(words, 'browser')
        throw fail('denied', 'the send no longer holds what the person confirmed')
      }
      if (work.stillHeld?.() === false) {
        saying(deps)(SEND_ENDED_LINE)
        record('failed')
        await sheet.failed(SEND_ENDED, 'browser')
        throw fail('denied', 'the send ended before it was signed')
      }
      // The last look before the key is used: whatever was awaited since Confirm may have been the deadline.
      mustBeWanted(context)
      uncut()
      const result = await work.act(working.signal)
      uncut()
      if (!result.ok) {
        if (result.reason === 'bad-signature') {
          const why = result.why === undefined ? '' : ` (${result.why})`
          saying(deps)(`${BAD_ANSWER_LINE}${why}`)
          noteProblem({ area: 'wallet', summary: refusalWords('bad-signature'), code: 'account-bad-signature', detail: `the answer of an Account was refused: it is no signature of its payload type, or it does not match its key${why}` })
        }
        record('failed')
        await sheet.failed(refusalWords(result.reason))
        throw fail(result.reason === 'rejected' ? 'denied' : 'unavailable', 'no provider can answer this call now')
      }
      record('signed')
      return result.value
    }
    return await Promise.race([afterConfirm(), stopped])
  } finally {
    over = true
    context.signal.removeEventListener('abort', end)
    sheet.finish()
  }
}

export async function frame (deps: SignFlowDeps, common: Common, facts: ConfirmFacts, risk: ConfirmSpec['risk'], operationScore: OperationScore, explained?: ConfirmExplained, readBy?: ReadBy, saidBy?: string): Promise<{ spec: ConfirmSpec, place: AskPlace }> {
  const { session, context } = common
  mustBeWanted(context)
  const place = placeOf(session.parties, deps.places)
  if (place.kind === 'none' || (place.kind === 'tab' && !place.stillOn())) throw fail('closed', 'the page that asked has left')
  const asking = await askingFor(place, session.parties, deps.siteScore)
  mustBeWanted(context)
  return {
    place,
    spec: {
      asker: asking.asker,
      ...(asking.onBehalfOf === undefined ? {} : { onBehalfOf: asking.onBehalfOf }),
      verb: common.verb,
      code: common.code,
      facts,
      ...(readBy === undefined ? {} : { readBy }),
      ...(saidBy === undefined ? {} : { saidBy }),
      operationScore,
      risk,
      ...(explained === undefined ? {} : { explained }),
      body: bodyOf(deps.entryOf(session.address.accountEntryId)),
      ...(common.confirmLabel === undefined ? {} : { confirmLabel: common.confirmLabel })
    }
  }
}

/** What the person is shown of one prepared request: the reading, its risk and score, and a provider's words for the call when one explains it. */
export interface RequestReading {
  readonly facts: ConfirmFacts
  /** Who read `facts`: set only when the Crypto of the job answered them. */
  readonly readBy?: ReadBy
  /** The integration whose words a line of the request's box holds: a declared name call carries the answering integration's word on the name's other records. */
  readonly saidBy?: string
  readonly risk: ConfirmSpec['risk']
  readonly score: OperationScore
  readonly explained?: ConfirmExplained
}

/** The facts a Crypto answered, drawn as an integration's words: every row is the request's own and never the shell's, whatever its label says, and every chip is the Crypto's and never one of the browser's flags. */
const quoted = (facts: CryptoFacts): ConfirmFacts => ({
  headline: facts.headline,
  rows: facts.rows.map((row): ConfirmRow => ({ label: row.label, value: row.value, payload: true })),
  chips: facts.chips.map((chip): ConfirmChip => ({ kind: chip.kind, text: chip.text, quoted: true }))
})

/** Whether the browser itself confirmed something of a request that no Crypto is told: a call to a contract a name system declared, which it read from the node, or a name change it holds the book entry of. */
const confirmedByBrowser = (hints: ReadHints): boolean => hints.eth?.nameCall !== undefined || hints.eth?.nameChange !== undefined

/** Who a sheet names as the reader of what the browser's own decoder read and confirmed, in the browser's own name and rating. */
export const BROWSER_READER: ReadBy = { name: 'Orivon', level: null, quoted: false }

/**
 * What the reader of a job answered for its request, and who it was: the facts, or undefined when it could not read them. A job with no Crypto is read by the decoder of its code, with no reader named.
 * A request the browser confirmed something of is read by the browser's own decoder, whichever installed Crypto prepared it (the test is the hints the browser holds, never which Crypto it is), and
 * the sheet names the browser as its reader: it states what the browser confirmed and no Crypto's words stand in for it.
 */
async function readFacts (deps: SignFlowDeps, job: Pick<SignJob, 'session' | 'code' | 'request' | 'style' | 'crypto'>, hints: ReadHints): Promise<{ readonly facts: ConfirmFacts, readonly readBy?: ReadBy } | undefined> {
  const { crypto, request } = job
  if (crypto === undefined || (!crypto.by.browser && confirmedByBrowser(hints))) {
    const outcome = await deps.decode(job.code, request.payload, hints.btc, hints.eth)
    return outcome.ok ? { facts: factsFromLine(outcome.facts, job.style), ...(crypto === undefined ? {} : { readBy: BROWSER_READER }) } : undefined
  }
  const read = await crypto.read(request, hints, answeredKeysOf(request, job.session))
  if (!read.ok) return undefined
  return { facts: crypto.by.browser ? read.facts : quoted(read.facts), readBy: readByOf(deps, crypto.by) }
}

/** Reads a prepared request: the facts its Crypto answers, the screening and the contract's score, each falling back as it must when it cannot answer. */
export async function readRequest (deps: SignFlowDeps, job: Pick<SignJob, 'session' | 'context' | 'code' | 'request' | 'style' | 'btc' | 'eth' | 'nameCall' | 'unreadable' | 'rows' | 'notes' | 'cautions' | 'crypto'>): Promise<RequestReading> {
  const { session, context, request } = job
  const say = saying(deps)
  const screening = screenPayload({ payloadType: request.payloadType, payload: request.payload, origin: originOf(session.principal), ...(job.btc === undefined ? {} : { btc: job.btc }) })
  // A call to a declared name-system contract is rated and read together with the node's look at it; every other call is decoded and rated as it was.
  const named = job.nameCall === undefined ? undefined : await readNamedCall({ start: job.nameCall, screening, scoreOf: deps.scoreOf, session, context, say, now: deps.now })
  const eth = named?.nameCall === undefined ? job.eth : { ...job.eth, nameCall: named.nameCall }
  const given = await readFacts(deps, job, { ...(job.btc === undefined ? {} : { btc: job.btc }), ...(eth === undefined ? {} : { eth }) })
  mustBeWanted(context)
  const decoded = given !== undefined ? withWarnings(given.facts, screening.warnings) : job.unreadable ?? UNREADABLE_FACTS
  const read = named?.changed === true ? withChangedCodeDanger(decoded) : decoded
  // What the browser's own reading warns of is drawn as the browser's whatever the Crypto that gave the facts wrote; a request nothing could read has no such lines.
  const readingCautions = given === undefined ? [] : screening.readingWarnings ?? []
  const asRead = withNotes(withRows(withCautions(read, [...job.cautions ?? [], ...readingCautions]), [...job.rows ?? [], ...named?.rows ?? []]), [...job.notes ?? [], ...named?.notes ?? []])
  const rating = named?.rating ?? await rateOperationFully(screening, deps.scoreOf, originOf(session.root))
  // Only a call no reader of the wallet's own claimed is explained by a provider; the others keep the words and the risk the wallet gave them.
  const called = given !== undefined && screening.call !== undefined && screening.contract !== undefined
    ? readCall({ rating, contract: screening.contract.address, call: screening.call, signer: session.text, base: screening.risk })
    : undefined
  if (called !== undefined) say(sayWords(called.words, called.risk, rating.code))
  const words = called?.words
  const readBy = given?.readBy
  const facts = withSpenderNamed(words === undefined ? asRead : applyWords(asRead, words, named?.used === true), rating.spender, screening.power?.address)
  // A line the request's box holds that no signed byte gave is the answering integration's own word, so the box is captioned with its name.
  const saidBy = named?.used === true && named.nameCall !== undefined && readBy?.quoted !== true && (named.notes?.length ?? 0) > 0 ? named.nameCall.integration : undefined
  return {
    facts,
    ...(readBy === undefined ? {} : { readBy }),
    ...(saidBy === undefined ? {} : { saidBy }),
    risk: given === undefined ? 'severe' : called?.risk.risk ?? screening.risk,
    score: rating.score,
    ...(words?.kind === 'explained' ? { explained: words.explained } : {})
  }
}

/** Who read a request: the browser's own code under its row's name, or an integration under the name it gave itself, qualified when that name would pass for the browser's, with the level its row holds. */
function readByOf (deps: SignFlowDeps, by: CryptoIdentity): ReadBy {
  return { name: by.browser ? by.name : providerNameShown(by.name, []), level: deps.levelOfRow?.(by.id) ?? null, quoted: !by.browser }
}

/** What the Crypto made of the signature of a prepared request (the signature itself for a request no Crypto of the wallet made), once the person confirmed it and the wallet judged the Account's answer. */
export async function confirmAndSign (deps: SignFlowDeps, job: SignJob): Promise<PlainValue> {
  const { session, context, request } = job
  // The keys the check of the answer will read are asked for now, so that the person confirms a request the wallet will be able to judge.
  await pinKeysFor(session, request)
  mustBeWanted(context)
  const reading = await readRequest(deps, job)
  const { spec, place } = await frame(deps, job, reading.facts, reading.risk, reading.score, reading.explained, reading.readBy, reading.saidBy)
  const signed = await confirmed(deps, {
    session,
    context,
    spec,
    place,
    entry: { kind: 'sign', operation: request.payloadType, scheme: request.scheme, path: request.path, headline: reading.facts.headline },
    ...(job.recheck === undefined ? {} : { recheck: job.recheck }),
    ...(job.rechecking === undefined ? {} : { rechecking: job.rechecking }),
    ...(job.stillHeld === undefined ? {} : { stillHeld: job.stillHeld }),
    ...(job.onConfirm === undefined ? {} : { onConfirm: job.onConfirm }),
    act: async (signal) => {
      const result = await session.account.accountOperate(session.address.accountId, request, { serving: context, signal })
      if (!result.ok) return result
      // An answer that came after the work was cut short is neither judged nor counted against the Account.
      if (signal.aborted) return CUT_SHORT
      const judged = await job.finish(result.signature)
      return signal.aborted ? CUT_SHORT : answered(deps, session, judged)
    }
  })
  // The call is a declared name call the person confirmed and the Account signed: the names it carries are not what the browser kept of them.
  if (job.nameCall?.kind === 'candidate') deps.nameChanged?.(job.nameCall.candidate.names ?? [])
  return signed
}

/** The result of a prepared private-message call, once the person confirmed it. The log line holds neither text. */
export async function confirmAndCipher (deps: SignFlowDeps, job: CipherJob): Promise<Extract<CipherResult, { ok: true }>> {
  const { session, context, request } = job
  const outcome = await deps.decode(job.code, job.factsPayload)
  mustBeWanted(context)
  const facts = outcome.ok ? factsFromLine(outcome.facts, 'sentences') : UNREADABLE_FACTS
  const { spec, place } = await frame(deps, job, facts, outcome.ok ? CIPHER_RISK : 'severe', 'not rated')
  return await confirmed(deps, {
    session,
    context,
    spec,
    place,
    entry: { kind: 'cipher', operation: request.direction, scheme: request.scheme, path: request.path },
    act: async (signal) => {
      const result = await session.account.accountCipher(session.address.accountId, request, { serving: context, signal })
      if (!result.ok) return result
      return signal.aborted ? CUT_SHORT : { ok: true, value: result }
    }
  })
}
