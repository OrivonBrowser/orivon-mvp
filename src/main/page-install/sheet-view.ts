// What the install sheet says, as data: main decides every word and every row, and the sheet's page only draws them. Pure over what the
// install found once the files were fetched and checked, so a page can neither add a row nor hide one.
import type { IntegrationType } from '../../contracts/index.js'
import { isVerifiedName } from '../../integrations/package-name.js'
import { drawnLine } from '../../standards/decoders/hidden-characters.js'
import { formatOriginForDisplay } from '../consent/grant-prompt-origin.js'
import type { PageSheetAsk } from '../integrations/page-install.js'
import type { QuestionBadge, RiskLevel } from '../shell/question/question-rows.js'

/** Add ignores presses for this long after the sheet is drawn and after the last key typed in it: the delay Chromium puts on its own install prompt. */
export const ADD_GUARD_MS = 500

const MAX_NAME = 120

/** One line of "It can:". `type` rows say what the package is made of; `grant` rows say what each of them is let do, with the words and the chip the popup's rows use. */
export type SheetRow =
  | { readonly kind: 'type', readonly type: IntegrationType, readonly names: readonly string[] }
  | { readonly kind: 'grant', readonly icon: 'code-network' | 'devices.hid', readonly words: string, readonly detail: string | undefined, readonly risk: RiskLevel }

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
  readonly askedBy: string
  readonly hashLine: string
  readonly button: 'Add' | 'Update'
  /** A row is High or Severe: the button takes a second press, as the question panel's does. */
  readonly risky: boolean
  readonly guardMs: number
}

/** What the sheet is told that the install did not find out: where the files are and who asked. */
export interface SheetFacts {
  /** The address the page gave, as `ipfs://<cid>` or `bzz://<reference>`. */
  readonly address: string
  /** The origin of the page that asked. */
  readonly askedBy: string
}

/** `text` cut to `head` and `tail` characters around an ellipsis when it is longer. */
export function shortened (text: string, head: number, tail: number): string {
  return text.length <= head + tail + 1 ? text : `${text.slice(0, head)}…${text.slice(-tail)}`
}

const countWords = (count: number): string => `${String(count)} ${count === 1 ? 'integration' : 'integrations'}`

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
    return [{ kind: 'grant', icon: choice.icon === 'devices.hid' ? 'devices.hid' : 'code-network', words: choice.message, detail: metered, risk: choice.risk ?? 'low' }]
  })
  const types = [...new Set(content.items.flatMap((item, position) => update === undefined || update.newItems.has(position) ? [item.type] : []))]
  const kinds = types.map((type): SheetRow => ({ kind: 'type', type, names: content.items.filter((item, position) => item.type === type && (update === undefined || update.newItems.has(position))).map((item) => drawnLine(item.name, MAX_NAME, '…')) }))
  const rows = [...kinds, ...grants]
  const verified = isVerifiedName(id, facts.askedBy)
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
    heading: update === undefined ? 'It can:' : 'It can now also:',
    rows,
    nothingNew: update !== undefined && rows.length === 0,
    note: ask.turnsAgentsOn ? 'AI agents are off in your browser. Adding an AI agent turns them on.' : undefined,
    askedBy: `Asked by ${formatOriginForDisplay(facts.askedBy)}`,
    hashLine: `The package matches the hash the page gave: ${shortened(ask.bundleHash, 14, 6)}`,
    button: update === undefined ? 'Add' : 'Update',
    risky: grants.some((row) => row.kind === 'grant' && (row.risk === 'high' || row.risk === 'severe')),
    guardMs: ADD_GUARD_MS
  }
}
