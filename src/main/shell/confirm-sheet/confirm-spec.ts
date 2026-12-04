// What a confirmation is, as data: the spec the wallet hands to `askConfirmation`, the view the sheet is drawn from,
// and the cleaning every string passes through on the way. No `electron` import, so it is unit tested without a window.
//
// Three parts: the frame (who asks, the asker's Web3 Score, the operation's score, the risk) and the facts strip are
// the shell's; only the body between them can be an integration's, and the sheet's own buttons answer. Everything
// here is read from what main holds, never from the page that asked or the integration that will sign.
import { LINE_BREAKS, MARK_RUN, SPELLING, TORN_SPELLING, spellHidden } from '../../../standards/decoders/hidden-characters.js'
import { readLook } from '../../../trust/provider-look.js'
import type { ProviderLook } from '../../../trust/provider-look.js'
import type { ScoreLevel } from '../../../trust/website-level.js'
import { needsDoublePress, type RiskLevel } from '../../consent/risk-scale.js'
import { DOUBLE_PRESS_MS, GUARD_MS } from '../question/question-spec.js'
import { MIN_SECOND_PRESS_MS } from './confirm-gate.js'
import type { PanelBands } from './panel-layout.js'
import { MAX_EARLIER_LENGTH, MAX_EARLIER_LINES, MAX_PAYMENT_LEGS, MAX_PAYMENT_ROUTES } from './payment-body.js'
import type { PaymentBody, PaymentLegView, PaymentRouteView } from './payment-body.js'
import { MAX_SERIES_STEPS, MAX_STEP_CHECKS, MAX_STEP_ROW_VALUE, MAX_STEP_ROWS } from './series-body.js'
import type { SeriesBody, SeriesPanel, SeriesStepView } from './series-body.js'

/** What a confirmation came to. `cancelled` is every way out that is not the person pressing Reject: a closed or navigated tab, a full queue, an abort. */
export type ConfirmAnswer = 'confirm' | 'reject' | 'cancelled'

/** Who asks: a site, by the origin main read from the tab, or the browser's own work that has no site (a payment leg, a refund). */
export type ConfirmAsker =
  | { readonly kind: 'site', readonly origin: string, readonly scoreLevel: ScoreLevel | null, readonly provider?: string, readonly look?: ProviderLook }
  | { readonly kind: 'internal', readonly label: string }

/** The score of the operation itself (the contract being called), or that none could be had in time. */
export type OperationScore = 'not rated' | { readonly level: ScoreLevel, readonly provider?: string }

/**
 * One line of the facts strip. `payload` marks a value that came out of the signed bytes (a message, a field name, a Nostr preview). `shell` marks a line the
 * browser's own code wrote about the request: it is drawn as the shell's whatever its label, which a line read from the request's words can never be.
 */
export interface ConfirmRow { readonly label: string, readonly value: string, readonly payload?: boolean, readonly shell?: true }

/** A flag on the operation: `danger` is black on red with a stop icon, `caution` is amber. */
export interface ConfirmChip { readonly kind: 'danger' | 'caution', readonly text: string }

/** What the code's decoder read from the payload itself, as plain data. */
export interface ConfirmFacts {
  readonly headline: string
  readonly rows: readonly ConfirmRow[]
  readonly chips: readonly ConfirmChip[]
}

/**
 * Who read the facts of the request: the Crypto's row name and its level (null when it has none), and whether its words are an integration's (`quoted`: the sheet draws them as
 * quoted words under that name and never as its own) or the browser's own code's. Set by main for the Crypto whose `read` answered the facts, and for no other reading.
 */
export interface ReadBy {
  readonly name: string
  readonly level: ScoreLevel | null
  readonly quoted: boolean
}

/** A piece of a provider's sentence: its own words, or a value Orivon read from the call's data. */
export type ConfirmSentencePart = { readonly text: string } | { readonly value: string }

/**
 * What a Web3 Score provider says a contract call does, drawn apart from the shell's own lines as the provider's (`by` names it). The
 * words are the provider's; every `value` is Orivon's own reading of the call's data, never the provider's, and a string among them is the
 * data's own text. Set by main, for a call to a contract none of the wallet's own readers claimed, and for no other request.
 */
export interface ConfirmExplained {
  readonly by: string
  /** The function with the provider's names for its parameters: `register(label, owner)`. */
  readonly signature: string
  readonly sentence: readonly ConfirmSentencePart[]
  readonly params: readonly { readonly name: string, readonly value: string }[]
  /** How many parameters past `MAX_EXPLAINED_PARAMS` are not listed. */
  readonly more: number
  /** What the provider adds for a person to know before signing, drawn with the details. */
  readonly note?: string
  /** For a call that makes others to the same contract: the sentence of each of the first `MAX_EXPLAINED_ITEMS`, in order, and how many calls come after them. */
  readonly items?: { readonly sentences: readonly (readonly ConfirmSentencePart[])[], readonly more: number }
  readonly movesValue: boolean
  readonly grantsPower: boolean
}

/**
 * The shell's own 'Details', the panel of the Account that will sign (drawn by the wallet's panel placement, never from a field a request
 * filled), the routes of a payment, or the steps of a series (which may name the Account's panel to be laid under them), the last two written by main from what it holds.
 */
export type ConfirmBody = { readonly kind: 'shell' } | { readonly kind: 'integration', readonly origin: string, readonly path: string } | PaymentBody | SeriesBody

export interface ConfirmSpec {
  readonly asker: ConfirmAsker
  /** The site a nested call is for, when `asker` is an integration working for it. */
  readonly onBehalfOf?: string
  /** What the person is asked to do, finishing 'asks you to': 'sign a message', 'send 0.50 ETH'. */
  readonly verb: string
  /** The standard code the call is made through. */
  readonly code: string
  readonly facts: ConfirmFacts
  /** Who read `facts`, when a Crypto did; absent for facts the browser wrote of a request no Crypto read. */
  readonly readBy?: ReadBy
  readonly operationScore: OperationScore
  readonly risk: RiskLevel
  /** The provider's explanation of a call to a contract none of the wallet's readers claimed; absent when no provider explains it. */
  readonly explained?: ConfirmExplained
  readonly body: ConfirmBody
  /** The accepting button's word; 'Sign' when left out. */
  readonly confirmLabel?: string
  /** The id the Account knows this operation by, which an Account's panel is told; the sheet's own id when left out. */
  readonly operationId?: string
  /** Where this signature stands in a payment that needs several (`Step 1 of 2: sign the swap`), set by main for a payment's own signatures. */
  readonly step?: string
  /**
   * The person opened the Account's panel to set it up: there is no request, so the sheet draws a title, the panel and one Close, the
   * panel is told it has no operation, and nothing answers but Close. The other fields name the Account and are drawn nowhere else.
   */
  readonly setup?: true
  /**
   * The words an AI agent gave for the call, possibly none (an empty string): the sheet draws them apart from the facts, under a line that says the
   * agent wrote them. Set by main from the plan the person accepted, never from a field of the call itself.
   */
  readonly agentWords?: string
  /**
   * The asking page's files came from a server over plain HTTP with nothing checking them: the facts strip carries the red Unprotected mark and a
   * line saying so. Set by main from the browser's own record of the document, never from a field a request filled.
   */
  readonly unprotected?: true
}

/** Where the sheet is in its life: asking, or after Confirm waiting for the Account, or told the Account could not sign. */
export type ConfirmPhase = 'ask' | 'waiting' | 'failed'

/**
 * Whose refusal a failed sheet reports. `browser` is Orivon's own, made before the Account was asked to sign, in a sentence that stands alone; a failure
 * with no kind is the Account's, and the sheet says so ahead of its reason. A fixed word main chooses, never a part of the text.
 */
export type FailureKind = 'browser'

/** What the page draws when an Account's panel goes in the body: the words over it, and the fixed rows main computed (see panel-layout.ts). */
export interface PanelFrame extends PanelBands {
  readonly name: string
}

/** What the page of the sheet is told on each show. */
export interface ConfirmView {
  readonly id: string
  readonly asker: ConfirmAsker
  readonly onBehalfOf: string | undefined
  readonly verb: string
  readonly code: string
  readonly facts: ConfirmFacts
  readonly readBy?: ReadBy
  readonly operationScore: OperationScore
  readonly risk: RiskLevel
  readonly riskWord: string
  readonly explained?: ConfirmExplained
  readonly body: ConfirmBody
  readonly confirmLabel: string
  readonly step: string | undefined
  /** Confirm is a pair of presses. */
  readonly doublePress: boolean
  readonly guardMs: number
  readonly doublePressMs: number
  readonly minSecondPressMs: number
  readonly phase: ConfirmPhase
  readonly failure: string | undefined
  /** Set on a failure that is the browser's own refusal; absent on an Account's. */
  readonly failureKind?: FailureKind | undefined
  /** A line the sheet shows in its waiting phase in place of its usual wait words, for what the browser does between Confirm and the Account. */
  readonly note?: string | undefined
  /** Set on a waiting sheet whose caller ends its work when the person cancels: the footer then has a Cancel beside the wait words. */
  readonly cancellable?: true | undefined
  /** Set only when `body` names a panel (an integration's, or a series' beside its steps) and that panel will be placed over the body. */
  readonly panel?: PanelFrame
  /** The most CSS pixels tall the sheet may be in this window (`roomForSheet`): a sheet with no panel is bounded to it, so only its rows scroll (the sheet with a panel has a height of its own). Absent when main does not know the window's size. */
  readonly room?: number
  /** Set when the panel is left out because the window is too short for the sheet, which trying again in the same window does not change. */
  readonly noRoom?: true
  /** The sheet is an Account's setup: no facts strip, no Reject or Confirm, one Close. */
  readonly setup?: true
  /** The asking page's files came from a server nothing could check: the facts strip says so under the red Unprotected mark. */
  readonly unprotected?: true
  /** What an AI agent said of the call; an empty string when it said nothing. Absent when no agent asks. */
  readonly agentWords?: string
}

/**
 * What one sheet lists and how long a row may be. A sign-in lists every part of what it signs (its statement whole, one row for each of its
 * resources: `MAX_DRAWN` and `MAX_RESOURCES` in `src/wallet/eth`, which a test holds under these), so a row may hold the longest text a message can carry
 * (the five characters a byte is drawn as at most, quotes included) and a sheet eighty rows. The rows scroll inside the strip, bounded by the room the window leaves the sheet (`ConfirmView.room`), and the headline, the pill and the two buttons stay where they are, so the length is never a way to push them out of reach.
 */
export const MAX_ROWS = 80
export const MAX_ROW_VALUE = 327_685
export const MAX_CHIPS = 4
const MAX_HEADLINE = 160
const MAX_LABEL = 40
export const MAX_CHIP = 64
const MAX_VERB = 80
const MAX_ORIGIN = 300
const MAX_CODE = 64
const MAX_PROVIDER = 60
const MAX_BUTTON = 20
const MAX_PATH = 300
const MAX_FAILURE = 200
const MAX_OPERATION_ID = 64
const MAX_PANEL_NAME = 60
const MAX_STEP = 80
const MAX_ROW_TEXT = 160
const MAX_ADDRESS = 128
const MAX_NOTICE = 200
const MAX_AGENT_WORDS = 160
const MAX_ROUTE_ID = 32
const MAX_CHECK = 240
const MAX_GAS = 60
/** The parameters a provider-explained call lists (`MAX_PARAM_ROWS` in `src/wallet/eth/explained-draw.ts`, which a test holds equal), the pieces of its sentence and how long each piece or value may be. */
export const MAX_EXPLAINED_PARAMS = 12
export const MAX_EXPLAINED_ITEMS = 3
const MAX_SENTENCE_PIECES = 12
const MAX_PIECE = 100
const MAX_EXPLAINED_SIGNATURE = 640
const MAX_PARAM_NAME = 32
const MAX_EXPLAINED_NOTE = 300

/** The labels the shell's own rows may wear. A row of any other label is the payload's, whatever its flag says. */
export const SHELL_LABELS: ReadonlySet<string> = new Set(['Network', 'From', 'To', 'Amount', 'Fee', 'Spender', 'Contract'])

const RISKS: readonly string[] = ['low', 'medium', 'high', 'severe']
const LEVELS: readonly unknown[] = [1, 2, 3, 4]

/**
 * One line of text a payload or a decoder wrote: line breaks become a space, every character that draws as nothing or as a blank
 * (control, format and bidirectional marks, the variation selectors, the Hangul fillers, the Braille blank) is spelled as `\u{...}` and never
 * dropped, so padding made of them shows as what it is wherever a reader forgot to spell it, runs of white space and of combining marks shrink,
 * and the length is capped. A value that holds a line reading 'Low risk' stays one line inside the payload style.
 */
export function cleanLine (text: unknown, max: number): string {
  if (typeof text !== 'string') return ''
  const flat = spellHidden(text.replace(LINE_BREAKS, ' ')).replace(MARK_RUN, '$1').replace(/\s+/gu, ' ').trim()
  const chars = [...flat]
  return chars.length <= max ? flat : `${chars.slice(0, max - 3).join('').replace(TORN_SPELLING, '')}...`
}

const cleanRisk = (risk: unknown): RiskLevel => typeof risk === 'string' && RISKS.includes(risk) ? risk as RiskLevel : 'severe'

function cleanLevel (level: unknown): ScoreLevel | null {
  return LEVELS.includes(level) ? level as ScoreLevel : null
}

function cleanAsker (asker: ConfirmAsker): ConfirmAsker {
  if (asker.kind === 'internal') return { kind: 'internal', label: cleanLine(asker.label, MAX_ORIGIN) }
  const provider = cleanLine(asker.provider, MAX_PROVIDER)
  const scoreLevel = cleanLevel(asker.scoreLevel)
  const look = scoreLevel === null ? undefined : readLook(asker.look)
  return { kind: 'site', origin: cleanLine(asker.origin, MAX_ORIGIN), scoreLevel, ...(provider === '' || scoreLevel === null ? {} : { provider }), ...(look === undefined ? {} : { look }) }
}

function cleanReadBy (readBy: ReadBy): ReadBy | undefined {
  const name = cleanLine(readBy.name, MAX_PROVIDER)
  return name === '' ? undefined : { name, level: cleanLevel(readBy.level), quoted: readBy.quoted === true }
}

function cleanOperationScore (score: OperationScore): OperationScore {
  if (score === 'not rated') return score
  const level = cleanLevel(score.level)
  if (level === null) return 'not rated'
  const provider = cleanLine(score.provider, MAX_PROVIDER)
  return { level, ...(provider === '' ? {} : { provider }) }
}

/**
 * The rows, cleaned. A row is drawn in the shell's style only when the browser's code marked it `shell`, or its label is one
 * of `SHELL_LABELS`, it is the first row with that label and the decoder did not flag it as the payload's; everything else
 * is drawn in the style a shell row never has, so a field name that spells 'To' or 'Fee' cannot pass for the shell's own line.
 * A row flagged as the payload's stays the payload's under a `shell` mark.
 */
function cleanRows (rows: readonly ConfirmRow[], maxRows = MAX_ROWS, maxValue = MAX_ROW_VALUE): readonly ConfirmRow[] {
  const taken = new Set<string>()
  const kept: ConfirmRow[] = []
  for (const row of rows) {
    if (kept.length >= maxRows) break
    const label = cleanLine(row.label, MAX_LABEL)
    const value = cleanLine(row.value, maxValue)
    if (label === '' && value === '') continue
    const shell = row.payload !== true && (row.shell === true || (SHELL_LABELS.has(label) && !taken.has(label)))
    if (SHELL_LABELS.has(label)) taken.add(label)
    kept.push({ label, value, ...(shell ? {} : { payload: true }) })
  }
  return kept
}

function cleanChips (chips: readonly ConfirmChip[]): readonly ConfirmChip[] {
  const kept: ConfirmChip[] = []
  for (const chip of chips) {
    const text = cleanLine(chip.text, MAX_CHIP)
    if (text === '' || kept.length >= MAX_CHIPS) continue
    kept.push({ kind: chip.kind === 'danger' ? 'danger' : 'caution', text })
  }
  return kept
}

const line = (text: unknown): string => cleanLine(text, MAX_ROW_TEXT)
const optionalLine = (text: unknown): string | undefined => {
  const cleaned = line(text)
  return cleaned === '' ? undefined : cleaned
}

function cleanLegView (leg: PaymentLegView): PaymentLegView {
  return { what: line(leg.what), score: line(leg.score), custody: line(leg.custody), lock: optionalLine(leg.lock), stoppers: line(leg.stoppers), ifItStops: line(leg.ifItStops), providerSays: optionalLine(leg.providerSays) }
}

function cleanRouteView (route: PaymentRouteView, at: number): PaymentRouteView {
  return {
    id: cleanLine(route.id, MAX_ROUTE_ID),
    number: at + 1,
    account: optionalLine(route.account),
    path: line(route.path),
    to: cleanLine(route.to, MAX_ADDRESS),
    toFull: cleanLine(route.toFull, MAX_ADDRESS),
    score: line(route.score),
    fee: line(route.fee),
    time: line(route.time),
    broken: optionalLine(route.broken),
    legs: route.legs.slice(0, MAX_PAYMENT_LEGS).map(cleanLegView)
  }
}

/** The routes of a payment sheet, cleaned like any text a facilitator or a page chose; the ids are kept whole, because they are what an answer names. */
function cleanPaymentBody (body: PaymentBody): PaymentBody {
  const routes = body.routes.slice(0, MAX_PAYMENT_ROUTES).map(cleanRouteView)
  const selected = routes.some((route) => route.id === body.selected) ? body.selected : undefined
  return {
    kind: 'payment',
    amount: line(body.amount),
    rule: optionalLine(body.rule),
    routes,
    selected,
    notice: body.notice === undefined || cleanLine(body.notice, MAX_NOTICE) === '' ? undefined : cleanLine(body.notice, MAX_NOTICE),
    canWaive: body.canWaive === true,
    waived: body.waived === true,
    setAside: optionalLine(body.setAside),
    earlier: (Array.isArray(body.earlier) ? body.earlier : []).map((each) => cleanLine(each, MAX_EARLIER_LENGTH)).filter((each) => each !== '').slice(0, MAX_EARLIER_LINES)
  }
}

/** Whether a cleaned text says nothing a person can read: it is empty, or holds only the spelling of characters that draw as nothing. */
const saysNothing = (cleaned: string): boolean => cleaned.replace(SPELLING, '').trim() === ''

/** A piece of a sentence cleaned like a line, except that the space a piece starts or ends with is kept: it is what holds the words and the values apart. */
function cleanPiece (text: unknown, max: number): string {
  if (typeof text !== 'string') return ''
  const body = cleanLine(text, max)
  return `${/^\s/u.test(text) ? ' ' : ''}${body}${body !== '' && /\s$/u.test(text) ? ' ' : ''}`
}

function cleanSentence (sentence: readonly ConfirmSentencePart[]): ConfirmSentencePart[] {
  return sentence.slice(0, MAX_SENTENCE_PIECES).map((piece): ConfirmSentencePart => 'text' in piece ? { text: cleanPiece(piece.text, MAX_PIECE) } : { value: cleanLine(piece.value, MAX_PIECE) })
}

const saysNothingAt = (sentence: readonly ConfirmSentencePart[]): boolean => sentence.every((piece) => saysNothing('text' in piece ? piece.text : piece.value))

/** The sentences of the calls a call makes, cleaned; null when one says nothing, for a block that left a call unsaid would show the others as the whole. */
function cleanItems (items: NonNullable<ConfirmExplained['items']>): NonNullable<ConfirmExplained['items']> | null {
  const sentences = items.sentences.slice(0, MAX_EXPLAINED_ITEMS).map(cleanSentence)
  if (sentences.some(saysNothingAt)) return null
  return { sentences, more: Number.isSafeInteger(items.more) ? Math.max(0, Math.min(items.more, 64)) : 0 }
}

function cleanExplained (explained: ConfirmExplained): ConfirmExplained | undefined {
  const by = cleanLine(explained.by, MAX_PROVIDER)
  const signature = cleanLine(explained.signature, MAX_EXPLAINED_SIGNATURE)
  const sentence = cleanSentence(explained.sentence)
  if (saysNothing(by) || saysNothing(signature) || saysNothingAt(sentence)) return undefined
  const items = explained.items === undefined ? undefined : cleanItems(explained.items)
  if (items === null) return undefined
  const note = explained.note === undefined ? '' : cleanLine(explained.note, MAX_EXPLAINED_NOTE)
  return {
    by,
    signature,
    sentence,
    params: explained.params.slice(0, MAX_EXPLAINED_PARAMS).map((param) => ({ name: cleanLine(param.name, MAX_PARAM_NAME), value: cleanLine(param.value, MAX_PIECE) })),
    more: Number.isSafeInteger(explained.more) ? Math.max(0, Math.min(explained.more, 64)) : 0,
    ...(note === '' ? {} : { note }),
    ...(items === undefined ? {} : { items }),
    movesValue: explained.movesValue === true,
    grantsPower: explained.grantsPower === true
  }
}

/** One step of a series, cleaned like the facts of a single request. A step that says nothing or lists more checks than the shape allows is refused, because the sheet must show everything the browser would sign. */
function cleanSeriesStep (step: SeriesStepView, at: number): SeriesStepView {
  const number = at + 1
  const headline = cleanLine(step.facts.headline, MAX_HEADLINE)
  if (saysNothing(headline)) throw new Error(`series step ${String(number)} needs a reading`)
  const checks = Array.isArray(step.checks) ? step.checks : []
  if (checks.length > MAX_STEP_CHECKS) throw new Error(`series step ${String(number)} lists at most ${String(MAX_STEP_CHECKS)} checks`)
  const explained = step.explained === undefined ? undefined : cleanExplained(step.explained)
  const label = optionalLine(step.label)
  return {
    number,
    facts: { headline, rows: cleanRows(step.facts.rows, MAX_STEP_ROWS, MAX_STEP_ROW_VALUE), chips: cleanChips(step.facts.chips) },
    risk: cleanRisk(step.risk),
    score: cleanOperationScore(step.score),
    ...(explained === undefined ? {} : { explained }),
    ...(label === undefined ? {} : { label }),
    checks: checks.map((each) => cleanLine(each, MAX_CHECK)).filter((each) => each !== ''),
    gas: cleanLine(step.gas, MAX_GAS)
  }
}

/** The panel a series names, cleaned as an integration body's origin and path are; none when either says nothing, so the sheet is drawn with the steps alone. */
function cleanSeriesPanel (panel: unknown): SeriesPanel | undefined {
  if (typeof panel !== 'object' || panel === null) return undefined
  const { origin, path } = panel as Record<string, unknown>
  const cleaned = { origin: cleanLine(origin, MAX_ORIGIN), path: cleanLine(path, MAX_PATH) }
  return saysNothing(cleaned.origin) || saysNothing(cleaned.path) ? undefined : cleaned
}

function cleanSeriesBody (body: SeriesBody): SeriesBody {
  const steps: readonly SeriesStepView[] = Array.isArray(body.steps) ? body.steps : []
  if (steps.length === 0) throw new Error('a series needs steps')
  if (steps.length > MAX_SERIES_STEPS) throw new Error(`a series has at most ${String(MAX_SERIES_STEPS)} steps`)
  const title = optionalLine(body.title)
  const panel = cleanSeriesPanel(body.panel)
  return { kind: 'series', ...(title === undefined ? {} : { title }), steps: steps.map(cleanSeriesStep), ...(panel === undefined ? {} : { panel }) }
}

/** The riskier of two levels. */
const higherRisk = (a: RiskLevel, b: RiskLevel): RiskLevel => RISKS.indexOf(b) > RISKS.indexOf(a) ? b : a

function cleanBody (body: ConfirmBody): ConfirmBody {
  if (body.kind === 'payment') return cleanPaymentBody(body)
  if (body.kind === 'series') return cleanSeriesBody(body)
  if (body.kind !== 'integration') return { kind: 'shell' }
  return { kind: 'integration', origin: cleanLine(body.origin, MAX_ORIGIN), path: cleanLine(body.path, MAX_PATH) }
}

/** The spec with every string cleaned and every enumeration kept inside its values (a risk that is not one of the four reads Severe). Throws when the asker, verb, code or headline says nothing once cleaned. */
export function cleanConfirmSpec (spec: ConfirmSpec): ConfirmSpec {
  const cleaned = cleanFields(spec)
  const who = cleaned.asker.kind === 'site' ? cleaned.asker.origin : cleaned.asker.label
  if (saysNothing(who)) throw new Error('a confirmation needs an asker')
  if (saysNothing(cleaned.verb)) throw new Error('a confirmation needs a verb')
  if (saysNothing(cleaned.code)) throw new Error('a confirmation needs a code')
  if (saysNothing(cleaned.facts.headline)) throw new Error('a confirmation needs a headline')
  return cleaned
}

function cleanFields (spec: ConfirmSpec): ConfirmSpec {
  const body = cleanBody(spec.body)
  const risk = body.kind === 'series' ? body.steps.reduce((worst, step) => higherRisk(worst, step.risk), cleanRisk(spec.risk)) : cleanRisk(spec.risk)
  const explained = spec.explained === undefined ? undefined : cleanExplained(spec.explained)
  const readBy = spec.readBy === undefined ? undefined : cleanReadBy(spec.readBy)
  const onBehalfOf = spec.onBehalfOf === undefined ? '' : cleanLine(spec.onBehalfOf, MAX_ORIGIN)
  const confirmLabel = spec.confirmLabel === undefined ? '' : cleanLine(spec.confirmLabel, MAX_BUTTON)
  const operationId = spec.operationId === undefined ? '' : cleanLine(spec.operationId, MAX_OPERATION_ID)
  const step = spec.step === undefined ? '' : cleanLine(spec.step, MAX_STEP)
  return {
    asker: cleanAsker(spec.asker),
    ...(onBehalfOf === '' ? {} : { onBehalfOf }),
    verb: cleanLine(spec.verb, MAX_VERB),
    code: cleanLine(spec.code, MAX_CODE),
    facts: { headline: cleanLine(spec.facts.headline, MAX_HEADLINE), rows: cleanRows(spec.facts.rows), chips: cleanChips(spec.facts.chips) },
    ...(readBy === undefined ? {} : { readBy }),
    operationScore: cleanOperationScore(spec.operationScore),
    risk,
    ...(explained === undefined ? {} : { explained }),
    body,
    ...(confirmLabel === '' ? {} : { confirmLabel }),
    ...(operationId === '' ? {} : { operationId }),
    ...(step === '' ? {} : { step }),
    ...(spec.agentWords === undefined ? {} : { agentWords: cleanLine(spec.agentWords, MAX_AGENT_WORDS) }),
    ...(spec.setup === true ? { setup: true as const } : {}),
    ...(spec.unprotected === true ? { unprotected: true as const } : {})
  }
}

/** Confirm is two presses at the high and severe levels, the one rule the whole consent surface shares. */
export const needsTwoPresses = (spec: Pick<ConfirmSpec, 'risk'>): boolean => needsDoublePress([spec.risk])

const RISK_WORD: Readonly<Record<RiskLevel, string>> = { low: 'Low risk', medium: 'Medium risk', high: 'High risk', severe: 'Severe' }

/** A failure reason as the sheet says it: one clean line. */
export const cleanFailure = (reason: unknown): string => cleanLine(reason, MAX_FAILURE)

/** A panel's name as the sheet says it, cleaned like any text a site chose. */
export const cleanPanelName = (name: unknown): string => cleanLine(name, MAX_PANEL_NAME)

/** The view the page is drawn from: the spec's words plus where the sheet is in its life, and the frame of the panel when one goes in the body. */
export function viewOf (id: string, spec: ConfirmSpec, phase: ConfirmPhase, failure?: string, panel?: PanelFrame, noRoom?: boolean, room?: number, note?: string, failureKind?: FailureKind): ConfirmView {
  return {
    id,
    asker: spec.asker,
    onBehalfOf: spec.onBehalfOf,
    verb: spec.verb,
    code: spec.code,
    facts: spec.facts,
    ...(spec.readBy === undefined ? {} : { readBy: spec.readBy }),
    operationScore: spec.operationScore,
    risk: spec.risk,
    riskWord: RISK_WORD[spec.risk],
    ...(spec.explained === undefined ? {} : { explained: spec.explained }),
    body: spec.body,
    confirmLabel: spec.confirmLabel ?? 'Sign',
    step: spec.step,
    doublePress: needsTwoPresses(spec),
    guardMs: GUARD_MS,
    doublePressMs: DOUBLE_PRESS_MS,
    minSecondPressMs: MIN_SECOND_PRESS_MS,
    phase,
    failure,
    ...(failureKind === undefined ? {} : { failureKind }),
    ...(note === undefined ? {} : { note }),
    ...(panel === undefined ? {} : { panel }),
    ...(room === undefined ? {} : { room }),
    ...(noRoom === true ? { noRoom: true as const } : {}),
    ...(spec.agentWords === undefined ? {} : { agentWords: spec.agentWords }),
    ...(spec.setup === true ? { setup: true as const } : {}),
    ...(spec.unprotected === true ? { unprotected: true as const } : {})
  }
}
