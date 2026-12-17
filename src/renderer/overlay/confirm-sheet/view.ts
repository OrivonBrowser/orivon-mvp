// What the confirmation sheet accepts from main, checked once at the edge so the drawing code can rely on the shape.
// Anything else closes the sheet rather than drawing a half-formed confirmation.
import type { RiskLevel } from '../../../main/consent/risk-scale.js'
import type { ConfirmBody, ConfirmView, FailureKind } from '../../../main/shell/confirm-sheet/confirm-spec.js'
import type { SeriesPanel } from '../../../main/shell/confirm-sheet/series-body.js'

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const RISKS: readonly unknown[] = ['low', 'medium', 'high', 'severe']
const LEVELS: readonly unknown[] = [1, 2, 3, 4]
const PHASES: readonly unknown[] = ['ask', 'waiting', 'failed']
const optionalString = (value: unknown): boolean => value === undefined || typeof value === 'string'

/** The kind of a failure main may send: the one fixed word, or none. */
export const isFailureKind = (value: unknown): value is FailureKind | undefined => value === undefined || value === 'browser'

function isAsker (value: unknown): boolean {
  if (!isRecord(value)) return false
  if (value['kind'] === 'internal') return typeof value['label'] === 'string'
  return value['kind'] === 'site' && typeof value['origin'] === 'string' && (value['scoreLevel'] === null || LEVELS.includes(value['scoreLevel'])) && optionalString(value['provider']) && (value['look'] === undefined || isRecord(value['look']))
}

function isOperationScore (value: unknown): boolean {
  return value === 'not rated' || (isRecord(value) && LEVELS.includes(value['level']) && optionalString(value['provider']))
}

function isReadBy (value: unknown): boolean {
  return isRecord(value) && typeof value['name'] === 'string' && (value['level'] === null || LEVELS.includes(value['level'])) && typeof value['quoted'] === 'boolean'
}

/** Whether the headline is drawn as the words of the Crypto that read the request: it is, unless the browser wrote the headline itself over the Crypto's (a call a provider explains). */
export const headlineQuoted = (view: Pick<ConfirmView, 'readBy' | 'facts'>): boolean => view.readBy?.quoted === true && view.facts.shellHeadline !== true

function isFacts (value: unknown): boolean {
  if (!isRecord(value) || typeof value['headline'] !== 'string') return false
  const { rows, chips } = value
  return (value['shellHeadline'] === undefined || value['shellHeadline'] === true) &&
    Array.isArray(rows) && rows.every((row) => isRecord(row) && typeof row['label'] === 'string' && typeof row['value'] === 'string' && (row['payload'] === undefined || typeof row['payload'] === 'boolean')) &&
    Array.isArray(chips) && chips.every((chip) => isRecord(chip) && (chip['kind'] === 'danger' || chip['kind'] === 'caution') && typeof chip['text'] === 'string' && (chip['quoted'] === undefined || chip['quoted'] === true))
}

const isSentence = (value: unknown): boolean => Array.isArray(value) && value.every((piece) => isRecord(piece) && (typeof piece['text'] === 'string' || typeof piece['value'] === 'string'))

const isCount = (value: unknown): boolean => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

function isExplained (value: unknown): boolean {
  if (!isRecord(value)) return false
  const { sentence, params, more, items } = value
  return typeof value['by'] === 'string' && typeof value['signature'] === 'string' && optionalString(value['note']) &&
    isSentence(sentence) && (items === undefined || (isRecord(items) && Array.isArray(items['sentences']) && items['sentences'].every(isSentence) && isCount(items['more']))) &&
    Array.isArray(params) && params.every((param) => isRecord(param) && typeof param['name'] === 'string' && typeof param['value'] === 'string') &&
    isCount(more) && typeof value['movesValue'] === 'boolean' && typeof value['grantsPower'] === 'boolean'
}

function isLegView (value: unknown): boolean {
  return isRecord(value) && ['what', 'score', 'custody', 'stoppers', 'ifItStops'].every((key) => typeof value[key] === 'string') && optionalString(value['lock']) && optionalString(value['providerSays'])
}

function isRouteView (value: unknown): boolean {
  return isRecord(value) && ['id', 'path', 'to', 'toFull', 'score', 'fee', 'time'].every((key) => typeof value[key] === 'string') && typeof value['number'] === 'number' &&
    optionalString(value['account']) && optionalString(value['broken']) && Array.isArray(value['legs']) && value['legs'].every(isLegView)
}

/** The body of a payment sheet as main sends it. */
function isPaymentBody (value: Record<string, unknown>): boolean {
  const { routes } = value
  return typeof value['amount'] === 'string' && optionalString(value['rule']) && Array.isArray(routes) && routes.every(isRouteView) && optionalString(value['selected']) &&
    optionalString(value['notice']) && typeof value['canWaive'] === 'boolean' && typeof value['waived'] === 'boolean' && optionalString(value['setAside']) &&
    Array.isArray(value['earlier']) && value['earlier'].every((each) => typeof each === 'string')
}

function isStepView (value: unknown): boolean {
  return isRecord(value) && typeof value['number'] === 'number' && isFacts(value['facts']) && RISKS.includes(value['risk']) && isOperationScore(value['score']) &&
    (value['explained'] === undefined || isExplained(value['explained'])) && optionalString(value['label']) &&
    Array.isArray(value['checks']) && value['checks'].every((each) => typeof each === 'string') && typeof value['gas'] === 'string'
}

/** The page of the Account that signs, as main names it: where its host serves it from. */
const isPanelRef = (value: unknown): boolean => isRecord(value) && typeof value['origin'] === 'string' && typeof value['path'] === 'string'

/** The body of a series sheet as main sends it: at least one step, each of the shape main writes, and the Account's panel when it has one. */
function isSeriesBody (value: Record<string, unknown>): boolean {
  const { steps } = value
  return optionalString(value['title']) && Array.isArray(steps) && steps.length > 0 && steps.every(isStepView) && (value['panel'] === undefined || isPanelRef(value['panel']))
}

/** The panel a body asks to have laid over the sheet: an integration body's page, or the Account's page a series names beside its steps. */
export function panelNamed (body: ConfirmBody): SeriesPanel | undefined {
  if (body.kind === 'integration') return { origin: body.origin, path: body.path }
  return body.kind === 'series' ? body.panel : undefined
}

/** The body the sheet draws once its panel is gone: the shell's own for an integration body, and the series with its steps alone. */
export function withoutPanel (body: ConfirmBody): ConfirmBody {
  if (body.kind === 'integration') return { kind: 'shell' }
  if (body.kind !== 'series' || body.panel === undefined) return body
  const { panel: _gone, ...steps } = body
  return steps
}

function isBody (value: unknown): boolean {
  if (!isRecord(value)) return false
  if (value['kind'] === 'payment') return isPaymentBody(value)
  if (value['kind'] === 'series') return isSeriesBody(value)
  return value['kind'] === 'shell' || (value['kind'] === 'integration' && typeof value['origin'] === 'string' && typeof value['path'] === 'string')
}

/** A height or a top band main gave the sheet that carries a panel: a number of CSS pixels no taller than any window. */
const isPanelHeight = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 2000

function isPanelFrame (value: unknown): boolean {
  return isRecord(value) && typeof value['name'] === 'string' && ['top', 'label', 'foot', 'height'].every((key) => typeof value[key] === 'number' && Number.isFinite(value[key]) && (value[key] as number) >= 0 && (value[key] as number) <= 2000)
}

/** The room main sends for the sheet: a whole number of CSS pixels no taller than any window. */
export const isRoom = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 10_000

/**
 * The room under which the sheet scrolls as a whole instead of pinning the headline and the buttons and scrolling the rows: past the lines of
 * the shell, the buttons and a headline with its chips, a room this short would leave the rows only a few pixels. The window that gives it is
 * about 530 pixels of content or less.
 */
export const TIGHT_ROOM_PX = 440

/** What the footer of a failed sheet says: a refusal of the browser as it came, and a failure of the Account after the words that name the Account. */
export const failureWords = (failure: string | undefined, kind: FailureKind | undefined): string =>
  kind === 'browser' ? failure ?? 'Orivon stopped this, and nothing was sent.' : `Your account could not sign: ${failure ?? 'it gave no reason'}`

/** What the footer says while the sheet waits: the line main put there, else the wait of the payment or of the account. */
export const waitingWords = (view: ConfirmView): string => view.note ?? (view.body.kind === 'payment' ? 'Getting your payment ready...' : 'Waiting for your account...')

export function isConfirmView (value: unknown): value is ConfirmView {
  if (!isRecord(value)) return false
  return typeof value['id'] === 'string' && isAsker(value['asker']) && optionalString(value['onBehalfOf']) && typeof value['verb'] === 'string' &&
    typeof value['code'] === 'string' && isFacts(value['facts']) && (value['readBy'] === undefined || isReadBy(value['readBy'])) && isOperationScore(value['operationScore']) && RISKS.includes(value['risk']) &&
    typeof value['riskWord'] === 'string' && isBody(value['body']) && typeof value['confirmLabel'] === 'string' && typeof value['doublePress'] === 'boolean' &&
    typeof value['guardMs'] === 'number' && typeof value['doublePressMs'] === 'number' && typeof value['minSecondPressMs'] === 'number' &&
    PHASES.includes(value['phase']) && optionalString(value['failure']) && isFailureKind(value['failureKind']) && optionalString(value['note']) && (value['cancellable'] === undefined || value['cancellable'] === true) && optionalString(value['step']) && (value['panel'] === undefined || isPanelFrame(value['panel'])) && (value['room'] === undefined || isRoom(value['room'])) && (value['setup'] === undefined || value['setup'] === true) &&
    (value['unprotected'] === undefined || value['unprotected'] === true) && optionalString(value['agentWords']) && (value['explained'] === undefined || isExplained(value['explained']))
}

/** The line under the red Unprotected mark of a sheet whose asker's files nothing checked. */
export const UNPROTECTED_LINE = 'This page\'s files came over plain HTTP from a server nothing could check, so anyone on the network could have changed what it asks you to pay.'

/**
 * The line over an Account's panel, so the person knows whose words they are reading. The origin is the part the browser vouches for, and so
 * is `camera`, which main turns on when it has answered the panel's camera request: it is a part of its own, so a long name cannot cut it.
 */
export const shownByParts = (name: string, origin: string, cameraOn = false): { readonly name: string, readonly camera?: string, readonly origin: string } =>
  ({ name: `Shown by ${name}`, ...(cameraOn ? { camera: ', camera on' } : {}), origin: `(${origin})` })
export const shownByText = (name: string, origin: string, cameraOn = false): string => { const parts = shownByParts(name, origin, cameraOn); return `${parts.name}${parts.camera ?? ''} ${parts.origin}` }

/** `{ type: 'camera', id, on }` as main sends it when the panel's camera goes on or off, or undefined. */
export function asCamera (event: unknown): { readonly id: string, readonly on: boolean } | undefined {
  if (!isRecord(event) || event['type'] !== 'camera' || Object.keys(event).length !== 3) return undefined
  const { id, on } = event
  return typeof id === 'string' && typeof on === 'boolean' ? { id, on } : undefined
}

/** `{ type: 'panel-bands', id, top, height }` as main sends it when the window or the panel gives the sheet that carries a panel another top band and height, or undefined. */
export function asPanelBands (event: unknown): { readonly id: string, readonly top: number, readonly height: number } | undefined {
  if (!isRecord(event) || event['type'] !== 'panel-bands' || Object.keys(event).length !== 4) return undefined
  const { id, top, height } = event
  return typeof id === 'string' && isPanelHeight(top) && isPanelHeight(height) ? { id, top, height } : undefined
}

/** The caption of the box that holds an AI agent's reason for a call, and the line when it gave none. */
export const AGENT_CAPTION = 'The AI agent says (its words, not the browser\'s)'
export const AGENT_NO_REASON = 'The agent gave no reason.'

/** The caption of the framed block that holds what a provider says a call does, so the person knows whose words they are reading. */
export const explainsCaption = (by: string): string => `${by} explains`
/** The label of the provider's note among the sheet's details. */
export const saysLabel = (by: string): string => `What ${by} says`
export const MOVES_VALUE_TAG = 'Moves value'
export const GRANTS_POWER_TAG = 'Grants power'
/** The line for parameters the block does not list. */
export const moreParamsText = (count: number): string => `+${count.toString()} more`
/** The line for calls a call makes that the block does not list. */
export const moreItemsText = (count: number): string => `and ${count.toString()} more`

/** The caption over the site's own words for a step and for the whole series, so the person knows whose words they are reading. */
export const SITE_STEP_CAPTION = 'The site calls this step'
export const SITE_SERIES_CAPTION = 'The site calls this series'

/** What the browser does with a series, in its own voice, under the steps. */
export const SERIES_CLOSING = 'Each step is sent only after the one before is in a block and succeeded. If a step fails or a condition no longer holds, nothing after it is sent.'

/** A step's place in the series: `Step 2 of 6`. */
export const stepName = (number: number, of: number): string => `Step ${String(number)} of ${String(of)}`

const RISK_WORDS: Readonly<Record<RiskLevel, string>> = { low: 'Low risk', medium: 'Medium risk', high: 'High risk', severe: 'Severe' }

/** A step's risk in words, the sheet's own table: a test holds it equal to `riskWord` of the view main builds. */
export const riskWordOf = (risk: RiskLevel): string => RISK_WORDS[risk]

/** The words of a step's contract score, like the operation's: `Contract L3 (Alpha)`, `Contract not rated`. */
export function stepScoreText (score: ConfirmView['operationScore']): string {
  if (score === 'not rated') return 'Contract not rated'
  return score.provider === undefined ? `Contract L${String(score.level)}` : `Contract L${String(score.level)} (${score.provider})`
}

/** The words of the operation's score: `Operation L3 (Alpha)`, `Operation L3`, `Operation not rated`. */
export function operationScoreText (score: ConfirmView['operationScore']): string {
  if (score === 'not rated') return 'Operation not rated'
  return score.provider === undefined ? `Operation L${String(score.level)}` : `Operation L${String(score.level)} (${score.provider})`
}

/** The asker's score beside the origin: `L4`, `L4 · Alpha`, `Not rated`. */
export function askerScoreText (level: number | null, provider: string | undefined): string {
  if (level === null) return 'Not rated'
  return provider === undefined ? `L${String(level)}` : `L${String(level)} · ${provider}`
}

/** The word on the button that refuses. */
export const REJECT_LABEL = 'Reject'

/** The word on the button that stops the Account's work once the sheet waits for it. */
export const CANCEL_LABEL = 'Cancel'

/**
 * What Escape does on the sheet. While the Account works it is the person's Cancel when the sheet offers one, so a key reaches what a click does, and nothing when it
 * does not, so the sheet and the wash behind it never leave the screen with the answer still to come. In every other phase the overlay's own Escape closes the sheet as Reject.
 */
export function escapeOn (view: Pick<ConfirmView, 'phase' | 'cancellable'> | undefined): 'cancel' | 'keep' | 'close' {
  if (view?.phase !== 'waiting') return 'close'
  return view.cancellable === true ? 'cancel' : 'keep'
}

/** The line over the buttons: it names the two that answer by the words they wear, so it can never send the person to a button that is not there. */
export function answerNote (view: Pick<ConfirmView, 'confirmLabel'>): string {
  return `Only ${REJECT_LABEL} and ${view.confirmLabel} here answer`
}

/** What the accepting button says: the label, then (for a pair of presses) that it takes two. */
export function confirmButtonText (view: Pick<ConfirmView, 'confirmLabel' | 'doublePress'>): string {
  return view.doublePress ? `${view.confirmLabel} (press twice)` : view.confirmLabel
}

/** What it says after the first press of the pair. */
export function againButtonText (view: Pick<ConfirmView, 'confirmLabel'>): string {
  return `Press again to ${view.confirmLabel.toLowerCase()}`
}

/** A question about a USB device, as main sends it: whose panel asks, and the rows to pick from. */
export interface StripView {
  readonly id: string
  readonly name: string
  readonly items: ReadonlyArray<{ readonly id: string, readonly title: string, readonly sub: string }>
}

const MAX_STRIP_ITEMS = 5

/** The strip main sends, checked once at the edge; anything else draws nothing. */
export function asStrip (event: unknown): StripView | undefined {
  if (!isRecord(event) || event['type'] !== 'strip' || typeof event['id'] !== 'string' || typeof event['name'] !== 'string') return undefined
  const { items } = event
  if (!Array.isArray(items) || items.length === 0 || items.length > MAX_STRIP_ITEMS) return undefined
  if (!items.every((item) => isRecord(item) && typeof item['id'] === 'string' && typeof item['title'] === 'string' && typeof item['sub'] === 'string')) return undefined
  return { id: event['id'], name: event['name'], items: items as StripView['items'] }
}

/** The words over the devices: with one device it is named in the line, with several the person is told to pick. */
export function stripLine (strip: Pick<StripView, 'name' | 'items'>): string {
  const [only] = strip.items
  const asks = `${strip.name} wants to connect to a USB device`
  return strip.items.length === 1 && only !== undefined ? `${asks}: ${only.title}` : `${asks}. Pick one:`
}
