// What the install sheet says, as data: main decides every word and every row, and the sheet's page only draws them. Pure over what the
// install found once the files were fetched and checked, so a page can neither add a row nor hide one.
import type { CapabilityKind, IntegrationType } from '../../contracts/index.js'
import { isVerifiedName } from '../../integrations/package-name.js'
import { drawnLine } from '../../standards/decoders/hidden-characters.js'
import { formatOriginForDisplay } from '../consent/grant-prompt-origin.js'
import type { PageSheetAsk } from '../integrations/page-install.js'
import type { QuestionBadge, RiskLevel } from '../shell/question/question-rows.js'
import { MAX_FACTS } from '../shell/question/question-spec.js'

/** Add ignores presses for this long after the sheet is drawn and after the last key typed in it: the delay Chromium puts on its own install prompt. */
export const ADD_GUARD_MS = 500

const MAX_NAME = 120
const MAX_FACT = 200

/** One line of "It can:". `type` rows say what the package is made of; `change` rows say what a held integration of an update does differently; `grant` rows say what each of them is let do, with the words and the chip the popup's rows use. */
export type SheetRow =
  | { readonly kind: 'type', readonly type: IntegrationType, readonly names: readonly string[] }
  | { readonly kind: 'change', readonly words: string }
  | { readonly kind: 'grant', readonly icon: CapabilityKind | 'code-network', readonly words: string, readonly detail: string | undefined, readonly risk: RiskLevel }

export interface SheetView {
  readonly mode: 'add' | 'update'
  readonly title: string
  readonly name: string
  /** The package's picture as a vetted `data:` URL; absent draws the letter tile. */
  readonly picture: string | undefined
  /** Who offers it: the asking site when the package is named under it, else the address the files are at. */
  readonly byline: string
  readonly verified: boolean
  /** The Web3 Score of the files' address, as the shield draws it. */
  readonly badge: QuestionBadge | undefined
  readonly packageLine: string
  /** `<old> -> <new>` on an update that knows the version it moves on from. */
  readonly change: string | undefined
  readonly heading: string
  readonly rows: readonly SheetRow[]
  /** An update that asks for nothing more: the sheet says so instead of listing. */
  readonly nothingNew: boolean
  readonly note: string | undefined
  /** What an update deletes with the version it replaces, each a line of its own. */
  readonly losses: readonly string[]
  /** The lines "Add from a site..." puts under its question, in its order: a provider's warning, the Web3 Score, the tests that passed, the node's integration level, why a row is shown softer. */
  readonly facts: readonly string[]
  readonly askedBy: string
  readonly hashLine: string
  readonly button: 'Add' | 'Update'
  /** A row is High or Severe, or a provider warns of the site: the button takes a second press, as the question panel's does. */
  readonly risky: boolean
  /** Why the button takes two presses, in the words the panel says it in; undefined when it takes one. */
  readonly twice: string | undefined
  readonly guardMs: number
}

/** What the sheet is told that the install did not find out: where the files are and who asked. */
export interface SheetFacts {
  /** The address of content the page gave. */
  readonly address: string
  /** The origin of the page that asked. */
  readonly askedBy: string
}

/** `text` cut to `head` and `tail` characters around an ellipsis when it is longer. */
export function shortened (text: string, head: number, tail: number): string {
  return text.length <= head + tail + 1 ? text : `${text.slice(0, head)}…${text.slice(-tail)}`
}

const countWords = (count: number): string => `${String(count)} ${count === 1 ? 'integration' : 'integrations'}`

const names = (list: readonly string[]): string => list.map((name) => drawnLine(name, MAX_NAME, '…')).join(', ')

/** An update is another origin to the browser: what the version held stored goes with it, and the sheet says so, the keys of an Account first. */
function lossLines (update: NonNullable<PageSheetAsk['update']>): string[] {
  return [
    ...(update.losesKeys.length === 0 ? [] : [`Updating deletes the recovery phrases of ${names(update.losesKeys)}. Back them up first, or the keys and what they hold are lost.`]),
    ...(update.dropped.length === 0 ? [] : [`Not in this version, so removed: ${names(update.dropped)}.`]),
    'What the version you have has stored is deleted.'
  ]
}

export function buildSheetView (ask: PageSheetAsk, facts: SheetFacts): SheetView {
  const { plan, content, update } = ask
  const record = plan.package?.record
  const id = plan.package?.name ?? ''
  const name = drawnLine(record?.title ?? id, MAX_NAME, '…')
  const choices = content.question.choices ?? []
  const granted = (index: number): boolean => choices[index]?.fixed === true || choices[index]?.on === true
  const wanted = (index: number): boolean => update === undefined || update.newRows.has(index)
  const grants = choices.flatMap((choice, index): SheetRow[] => {
    if (!granted(index) || !wanted(index)) return []
    const metered = choice.amount === undefined ? undefined : `${choice.amount.before} ${choice.amount.value === null ? (choice.amount.emptyWords ?? 'no limit') : String(choice.amount.value)} ${choice.amount.after}`
    // Every line the panel draws under a row is drawn here: it says which program runs, and what else an Add lets the integration do.
    const lines = [choice.detail, metered].filter((line): line is string => line !== undefined)
    return [{ kind: 'grant', icon: (choice.icon ?? 'code-network') as CapabilityKind | 'code-network', words: choice.message, detail: lines.length === 0 ? undefined : lines.join('\n'), risk: choice.risk ?? 'low' }]
  })
  const types = [...new Set(content.items.flatMap((item, position) => update === undefined || update.newItems.has(position) ? [item.type] : []))]
  const kinds = types.map((type): SheetRow => ({ kind: 'type', type, names: content.items.filter((item, position) => item.type === type && (update === undefined || update.newItems.has(position))).map((item) => drawnLine(item.name, MAX_NAME, '…')) }))
  const changes = (update?.changes ?? []).map((change): SheetRow => {
    const words = drawnLine(change.words, MAX_FACT, '…')
    return change.risk === undefined ? { kind: 'change', words } : { kind: 'grant', icon: 'code-network', words, detail: change.detail, risk: change.risk }
  })
  const rows = [...changes, ...kinds, ...grants]
  const verified = isVerifiedName(id, facts.askedBy)
  const highRow = [...changes, ...grants].some((row) => row.kind === 'grant' && (row.risk === 'high' || row.risk === 'severe'))
  const warned = (plan.score.warnings ?? []).length > 0
  const button = update === undefined ? 'Add' : 'Update'
  const losses = update === undefined ? [] : lossLines(update)
  const losesKeys = (update?.losesKeys.length ?? 0) > 0
  const twiceWhy = losesKeys ? 'it deletes recovery phrases' : highRow ? 'a high-risk row is on' : warned ? 'a Web3 Score provider warns about this package' : undefined
  const version = plan.read.manifest.version
  const from = update?.from
  return {
    mode: update === undefined ? 'add' : 'update',
    title: update === undefined ? `Add "${name}" to Orivon?` : `Update "${name}"?`,
    name,
    picture: ask.picture,
    byline: verified ? formatOriginForDisplay(facts.askedBy) : shortened(facts.address, 14, 6),
    verified,
    badge: plan.score.badge,
    packageLine: `Package ${id} · version ${version} · ${countWords(plan.items.length)}`,
    change: update === undefined || from === undefined ? undefined : `${from} -> ${version}`,
    heading: update === undefined ? 'It can:' : changes.length === 0 ? 'It can now also:' : 'What this update changes:',
    rows,
    nothingNew: update !== undefined && rows.length === 0,
    losses,
    note: ask.turnsAgentsOn ? 'AI agents are off in your browser. Adding an AI agent turns them on.' : undefined,
    facts: (content.question.facts ?? []).slice(0, MAX_FACTS).map((fact) => drawnLine(fact, MAX_FACT, '…')),
    askedBy: `Asked by ${formatOriginForDisplay(facts.askedBy)}`,
    hashLine: `The package matches the hash the page gave: ${shortened(ask.bundleHash, 14, 6)}`,
    button,
    risky: twiceWhy !== undefined,
    twice: twiceWhy === undefined ? undefined : `Press ${button} twice: ${twiceWhy}.`,
    guardMs: ADD_GUARD_MS
  }
}
