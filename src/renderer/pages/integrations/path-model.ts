// What happens to a request now, as the PATH strip over a list reads it, with no DOM: the cause ("A site asks for ETH_NET_0_1"),
// each step in order (a step that is off is skipped), and the outcome ("answered by ..."). `views/path-strip.ts` draws any
// `RequestPath`; a place that has a path of its own builds one with `orderedPath` or `exclusivePath` (or `RequestPath` by hand)
// and adds a function and a test here. Pure over the rows the page holds.
import { rowsOf, servedRowsOf } from './model.js'
import type { IntegrationGroup, IntegrationRow, IntegrationType, Snapshot } from './types.js'

/** A picture a chip carries when no integration's mark stands for the step. The view draws each by its own icon. */
export type PathGlyph = 'request' | 'link' | 'done' | 'miss' | 'search' | 'web3' | 'web2'

/** What stands before a chip's words: the mark of the integration it names, or a glyph of the path's own. */
export type PathMark =
  | { readonly kind: 'row', readonly name: string, readonly icon?: string, readonly iconUrl?: string }
  | { readonly kind: 'glyph', readonly glyph: PathGlyph }

/**
 * How a chip reads. `cause` starts the path; `step` is an integration or choice the request may reach; `first` is the one that
 * answers; `skipped` is one that is off; `answer` ends a path that was answered; `miss` ends one nothing answered.
 */
export type ChipLook = 'cause' | 'step' | 'first' | 'skipped' | 'answer' | 'miss'

export interface PathChip {
  readonly look: ChipLook
  readonly mark: PathMark
  /** Plain words before `text`: "A site asks for". */
  readonly pre?: string
  /** The chip's main words, in bold. */
  readonly text: string
  /** `text` is a code, an address or a scheme: drawn in a fixed-width face. */
  readonly mono?: true
  /** Plain words after `text`: "link". */
  readonly post?: string
  /** A small label on the chip: "skipped". */
  readonly tag?: string
  /** The hover and screen-reader words of the chip. */
  readonly title: string
  /** The arrow after the chip is lit: the request got this far. */
  readonly lit: boolean
}

export interface RequestPath {
  readonly chips: readonly PathChip[]
  /** The path in one sentence, for a screen reader. */
  readonly words: string
}

/** What starts a path: the request, as a person reads it. */
export interface PathCause {
  readonly glyph: PathGlyph
  readonly pre?: string
  readonly text: string
  readonly mono?: true
  readonly post?: string
}

/** What a path ends in when a step answered or nothing did. */
export const NO_ANSWER_WORDS = 'no answer'

/**
 * Words main fixes and this page copies, because a page imports types, never values, from main: the key of the group of names no
 * other resolver covers (`OTHER_NAMES_KEY`), the scope of a tunnel for the whole browser (`BROWSER_SCOPE`) and the name of the
 * built-in row that makes the browser ask where to open a link (`ASK_EACH_TIME`). A unit test holds each equal to main's.
 */
export const OTHER_NAMES_GROUP = '*'
export const BROWSER_TUNNEL_GROUP = 'browser'
export const ASK_EACH_TIME_NAME = 'Ask each time'

const chipWords = (chip: { readonly pre?: string | undefined, readonly text: string, readonly post?: string | undefined }): string =>
  [chip.pre, chip.text, chip.post].filter((part) => part !== undefined).join(' ')

const markOf = (row: IntegrationRow): PathMark => ({
  kind: 'row',
  name: row.name,
  ...(row.icon === undefined ? {} : { icon: row.icon }),
  ...(row.iconUrl === undefined ? {} : { iconUrl: row.iconUrl })
})

/** A row the request can reach: one that is on (or asks first). One that is off, idle in a group of one choice, or that Orivon turned off, is skipped. */
export const isTried = (row: IntegrationRow): boolean => (row.state === 'on' || row.state === 'ask') && row.turnedOff === undefined

function causeChip (cause: PathCause, lit: boolean): PathChip {
  return {
    look: 'cause',
    mark: { kind: 'glyph', glyph: cause.glyph },
    ...(cause.pre === undefined ? {} : { pre: cause.pre }),
    text: cause.text,
    ...(cause.mono === true ? { mono: true as const } : {}),
    ...(cause.post === undefined ? {} : { post: cause.post }),
    title: chipWords(cause),
    lit
  }
}

function stepChip (row: IntegrationRow, look: 'step' | 'first' | 'skipped', lit: boolean): PathChip {
  const tag = look === 'skipped' ? 'skipped' : row.state === 'ask' ? 'asks first' : undefined
  const title = row.turnedOff !== undefined
    ? `${row.name} was turned off by Orivon`
    : row.state === 'off' ? `${row.name} is off` : row.state === 'ask' ? `${row.name} asks you first` : row.name
  return { look, mark: markOf(row), text: row.name, ...(tag === undefined ? {} : { tag }), title, lit }
}

function answerChip (row: IntegrationRow): PathChip {
  return { look: 'answer', mark: markOf(row), pre: 'answered by', text: row.name, title: `Answered by ${row.name}`, lit: false }
}

/** The end of a path nothing answered. `text` says why when it is not just that nothing is on. */
function missChip (text = NO_ANSWER_WORDS): PathChip {
  return { look: 'miss', mark: { kind: 'glyph', glyph: 'miss' }, text, title: text, lit: false }
}

function pathOf (chips: readonly PathChip[], cause: PathCause, outcome: string): RequestPath {
  return { chips, words: `${chipWords(cause)}, ${outcome}.` }
}

/**
 * The path of a group tried in order: the cause, every row in the order given (one that is off skipped), and the first row that
 * is on as the one that answers. A group nothing in is on ends in no answer.
 */
export function orderedPath (cause: PathCause, rows: readonly IntegrationRow[]): RequestPath {
  const hit = rows.findIndex(isTried)
  const chips: PathChip[] = [causeChip(cause, true)]
  rows.forEach((row, at) => {
    const lit = hit === -1 || at < hit
    chips.push(stepChip(row, !isTried(row) ? 'skipped' : at === hit ? 'first' : 'step', lit))
  })
  const answered = rows[hit]
  chips.push(answered === undefined ? missChip() : answerChip(answered))
  return pathOf(chips, cause, answered === undefined ? NO_ANSWER_WORDS : `answered by ${answered.name}`)
}

/** What a chosen row makes happen, in words that stand after its own chip. `blocked` is why nothing happens though a row is chosen. */
export interface ExclusiveOutcome {
  readonly done: (row: IntegrationRow) => string
  /** Said when no row is chosen; `no answer` when absent. */
  readonly none?: string
  readonly blocked?: (snapshot: Snapshot) => string | undefined
}

/** The row an exclusive group has chosen: the one that is on. */
export const chosenRow = (rows: readonly IntegrationRow[]): IntegrationRow | undefined => rows.find(isTried)

/** The path of a group where one row is chosen: the cause, the chosen row, and what it makes happen. */
export function exclusivePath (cause: PathCause, chosen: IntegrationRow | undefined, outcome: ExclusiveOutcome, snapshot: Snapshot): RequestPath {
  const blocked = chosen === undefined ? undefined : outcome.blocked?.(snapshot)
  if (chosen === undefined || blocked !== undefined) {
    const why = blocked ?? outcome.none ?? NO_ANSWER_WORDS
    const chips = [causeChip(cause, true), ...(chosen === undefined ? [] : [stepChip(chosen, 'step', false)]), missChip(why)]
    return pathOf(chips, cause, why)
  }
  const done = outcome.done(chosen)
  const end: PathChip = { look: 'answer', mark: { kind: 'glyph', glyph: 'done' }, text: done, title: `${chosen.name}: ${done}`, lit: false }
  return pathOf([causeChip(cause, true), stepChip(chosen, 'first', true), end], cause, `${chosen.name}, ${done}`)
}

/** What the Search page has the person type, to read the path of a search by: one word, so the address it opens is the engine's own with that word in it. */
export const SEARCH_EXAMPLE = 'uniswap'

/** The engine a mode searches with: a row of the registry, or the person's own address. */
export type SearchStep = { readonly kind: 'row', readonly row: IntegrationRow } | { readonly kind: 'custom' }

export interface SearchPathInput {
  readonly mode: 'web3' | 'web2'
  /** None while no engine of the mode is on. */
  readonly engine: SearchStep | undefined
  /** What the engine opens, `%s` where the words go; none while the person's own address cannot be used. */
  readonly address: string | undefined
  /** The engine that searches in the place of an address that cannot be used. */
  readonly instead?: string
  /** The shipped engine the address bar searches with while no engine of the mode is on. */
  readonly fallback?: IntegrationRow
}

export const CUSTOM_ENGINE_WORDS = 'Your search address'

/** The path of an address-bar search: what is typed, the mode, the engine of that mode and the address it opens. */
export function searchPath (input: SearchPathInput): RequestPath {
  const mode = input.mode === 'web3' ? 'Web3' : 'Web2'
  const cause: PathCause = { glyph: 'search', pre: 'You type', text: SEARCH_EXAMPLE, mono: true }
  const chips: PathChip[] = [causeChip(cause, true), { look: 'first', mark: { kind: 'glyph', glyph: input.mode }, text: mode, title: `Searched on the ${mode}`, lit: true }]
  const { engine } = input
  if (engine === undefined) {
    const { fallback } = input
    if (fallback === undefined) {
      chips.push(missChip(`No ${mode} engine is on`))
      return pathOf(chips, cause, `searched on the ${mode}, but no ${mode} engine is on`)
    }
    const address = fallback.search?.address?.split('%s').join(SEARCH_EXAMPLE)
    chips.push({ look: 'step', mark: markOf(fallback), text: fallback.name, tag: 'none on', title: `No ${mode} engine is on, so ${fallback.name} searches`, lit: address !== undefined })
    if (address !== undefined) chips.push({ look: 'answer', mark: { kind: 'glyph', glyph: 'link' }, text: address, mono: true, title: address, lit: false })
    return pathOf(chips, cause, `searched on the ${mode}, where no engine is on, so ${fallback.name} searches${address === undefined ? '' : ` and opens ${address}`}`)
  }
  const name = engine.kind === 'row' ? engine.row.name : CUSTOM_ENGINE_WORDS
  chips.push({ look: 'step', mark: engine.kind === 'row' ? markOf(engine.row) : { kind: 'glyph', glyph: 'link' }, text: name, title: name, lit: true })
  if (input.address === undefined) {
    const why = input.instead === undefined ? 'Not set yet' : `Not set yet, so ${input.instead} is used`
    chips.push(missChip(why))
    return pathOf(chips, cause, `searched on the ${mode} with ${name}, which is not set yet${input.instead === undefined ? '' : `, so ${input.instead} is used`}`)
  }
  const opens = input.address.split('%s').join(SEARCH_EXAMPLE)
  chips.push({ look: 'answer', mark: { kind: 'glyph', glyph: 'link' }, text: opens, mono: true, title: opens, lit: false })
  return pathOf(chips, cause, `searched on the ${mode} with ${name}, which opens ${opens}`)
}

const mono = (text: string): { readonly text: string, readonly mono: true } => ({ text, mono: true })

/** The host of a site's address, as a person reads it; the address itself when it is not one. */
function siteOf (origin: string): string {
  try {
    return new URL(origin).host
  } catch {
    return origin
  }
}

type CauseOf = (group: IntegrationGroup) => PathCause

/** What a link scheme's chosen row makes happen: the built-in row that asks leaves the choice to the person. */
function linkSchemeDone (row: IntegrationRow): string {
  return row.builtIn && row.name === ASK_EACH_TIME_NAME ? 'it asks you where to open it' : 'it opens the link'
}

/** The types whose rows are tried in order, with the request each group answers. */
const ORDERED_CAUSES: Readonly<Partial<Record<IntegrationType, CauseOf>>> = {
  'network-node': (group) => ({ glyph: 'request', pre: 'A site asks for', ...mono(group.key) }),
  'name-resolution': (group) => group.key === OTHER_NAMES_GROUP
    ? { glyph: 'request', pre: 'You open', text: 'any other name' }
    : { glyph: 'request', pre: 'You open a name ending', ...mono(group.key) }
}

interface ExclusiveWords extends ExclusiveOutcome {
  readonly cause: CauseOf
}

/** The types where one row is chosen, with the request each group answers and what the chosen row makes happen. */
const EXCLUSIVE_WORDS: Readonly<Partial<Record<IntegrationType, ExclusiveWords>>> = {
  tunnel: {
    cause: (group) => ({ glyph: 'request', pre: 'You open', text: group.key === BROWSER_TUNNEL_GROUP ? 'any site' : siteOf(group.key) }),
    done: () => 'your traffic goes through it',
    none: 'no tunnel is on'
  },
  crypto: {
    cause: (group) => ({ glyph: 'request', pre: 'A site asks for', ...mono(group.key) }),
    done: () => 'it answers'
  },
  dashboard: {
    cause: () => ({ glyph: 'request', pre: 'You open', text: 'a new tab' }),
    done: () => 'the new tab shows it'
  },
  'ai-agent': {
    cause: () => ({ glyph: 'request', pre: 'You ask', text: 'the AI agent' }),
    done: () => 'it answers',
    blocked: (snapshot) => snapshot.agentsOn === false ? 'AI agents are off' : undefined
  },
  protocol: {
    cause: (group) => ({ glyph: 'link', pre: 'You open a', ...mono(`${group.key}://`), post: 'address' }),
    done: () => 'it serves the pages'
  },
  'link-scheme': {
    cause: (group) => ({ glyph: 'link', pre: 'You click a', ...mono(`${group.key}:`), post: 'link' }),
    done: linkSchemeDone
  }
}

/**
 * The path of one group of a list, or null for a group that has none: an additive group (every row that is on is available, so
 * nothing is a path), and the types whose pages draw their own (Search, Standards, Scores, Loading). The rows are the group's own,
 * then the rows stored under another key that serve it, in the order the list draws them.
 */
export function pathOfGroup (snapshot: Snapshot, group: IntegrationGroup): RequestPath | null {
  const rows = [...rowsOf(snapshot, group), ...servedRowsOf(snapshot, group)]
  if (group.kind === 'ordered') {
    const cause = ORDERED_CAUSES[group.type]
    return cause === undefined ? null : orderedPath(cause(group), rows)
  }
  if (group.kind === 'exclusive') {
    const words = EXCLUSIVE_WORDS[group.type]
    if (words === undefined) return null
    return exclusivePath(words.cause(group), chosenRow(rows), words, snapshot)
  }
  return null
}
