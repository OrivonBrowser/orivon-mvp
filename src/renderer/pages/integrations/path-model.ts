// What happens to a request now, as the PATH strip over a list reads it, with no DOM: the cause ("A site asks for ETH_NET_0_1"),
// each step in order (a step that is off is skipped), and the outcome ("answered by ..."). `views/path-strip.ts` draws any
// `RequestPath`; a place that has a path of its own builds one with `orderedPath` or `exclusivePath` (or `RequestPath` by hand)
// and adds a function and a test here. Pure over the rows the page holds.
import type { LoadMode } from '../../../protocols/resolution/load-order.js'
import { CHOICE_NAMES, currentChoice, openerFor } from './link-schemes-model.js'
import { rowsOf, servedRowsOf } from './model.js'
import type { IntegrationGroup, IntegrationRow, IntegrationType, Snapshot } from './types.js'

/** A picture a chip carries when no integration's mark stands for the step. The view draws each by its own icon. `ask` and `system` are the two choices of a link scheme that no integration stands for. */
export type PathGlyph = 'request' | 'link' | 'done' | 'miss' | 'shield' | 'power' | 'ask' | 'system' | 'search' | 'web3' | 'web2'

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
 * other resolver covers (`OTHER_NAMES_KEY`) and the scope of a tunnel for the whole browser (`BROWSER_SCOPE`). A unit test holds each
 * equal to main's.
 */
export const OTHER_NAMES_GROUP = '*'
export const BROWSER_TUNNEL_GROUP = 'browser'
/** The ids of the two tunnels Orivon ships, which the whole-browser tunnel's path finds by the default tunnel's kind. */
const BUILT_IN_TUNNEL_ID = { nym: 'builtin:nym', socks5: 'builtin:socks5' } as const

const chipWords = (chip: { readonly pre?: string | undefined, readonly text: string, readonly post?: string | undefined }): string =>
  [chip.pre, chip.text, chip.post].filter((part) => part !== undefined).join(' ')

/** What a path reads of a step: any row of a list, or a loader of the load order, which the page maps to these. */
export type PathRow = Pick<IntegrationRow, 'name' | 'state' | 'turnedOff' | 'switchedOff' | 'icon' | 'iconUrl'>

const markOf = (row: PathRow): PathMark => ({
  kind: 'row',
  name: row.name,
  ...(row.icon === undefined ? {} : { icon: row.icon }),
  ...(row.iconUrl === undefined ? {} : { iconUrl: row.iconUrl })
})

/** A row the request can reach: one that is on (or asks first). One that is off, idle in a group of one choice, that Orivon turned off, or whose provider is switched off, is skipped: the router goes past it. */
export const isTried = (row: Pick<PathRow, 'state' | 'turnedOff' | 'switchedOff'>): boolean => (row.state === 'on' || row.state === 'ask') && row.turnedOff === undefined && row.switchedOff === undefined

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

function stepChip (row: PathRow, look: 'step' | 'first' | 'skipped', lit: boolean): PathChip {
  const tag = look === 'skipped' ? 'skipped' : row.state === 'ask' ? 'asks first' : undefined
  const title = row.turnedOff !== undefined
    ? `${row.name} was turned off by Orivon`
    : row.state === 'off' ? `${row.name} is off`
    : row.switchedOff !== undefined ? `${row.name} is switched off` : row.state === 'ask' ? `${row.name} asks you first` : row.name
  return { look, mark: markOf(row), text: row.name, ...(tag === undefined ? {} : { tag }), title, lit }
}

function answerChip (row: PathRow, verb: string): PathChip {
  return { look: 'answer', mark: markOf(row), pre: verb, text: row.name, title: `${verb[0]?.toUpperCase() ?? ''}${verb.slice(1)} ${row.name}`, lit: false }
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
 * is on as the one that answers, said as `verb` ("answered by"). A group nothing in is on ends in no answer.
 */
export function orderedPath (cause: PathCause, rows: readonly PathRow[], verb = 'answered by'): RequestPath {
  const hit = rows.findIndex(isTried)
  const chips: PathChip[] = [causeChip(cause, true)]
  rows.forEach((row, at) => {
    const lit = hit === -1 || at < hit
    chips.push(stepChip(row, !isTried(row) ? 'skipped' : at === hit ? 'first' : 'step', lit))
  })
  const answered = rows[hit]
  chips.push(answered === undefined ? missChip() : answerChip(answered, verb))
  return pathOf(chips, cause, answered === undefined ? NO_ANSWER_WORDS : `${verb} ${answered.name}`)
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

/** What a tunnel's path says when a tunnel carries the request, when no tunnel is on, and while nothing is sent through a tunnel (a tunnel carries a site only once the person sends it, or everything). */
const TUNNEL_CARRIES_WORDS = 'your traffic goes through it'
const NO_TUNNEL_ON_WORDS = 'no tunnel is on'
export const NO_TUNNEL_WORDS = 'no tunnel until you send a site through one'

/**
 * The path of a site that has no tunnel of its own, as the browser's tunnel setting makes it. A tab or a site goes through a tunnel only once the person sends it through one,
 * and everything goes through the default tunnel only while the whole browser is sent through a tunnel, so with that off the path ends in no tunnel, whichever row is marked Default.
 * With it on, the default tunnel carries it: the installed tunnel only while the setting names it, else Nym or the person's proxy. A tunnel that is failing does not carry it.
 */
function browserTunnelPath (snapshot: Snapshot, rows: readonly IntegrationRow[]): RequestPath {
  const cause: PathCause = { glyph: 'request', pre: 'You open', text: 'any site' }
  const facts = snapshot.browserTunnel
  if (facts?.everywhere !== true) return pathOf([causeChip(cause, true), missChip(NO_TUNNEL_WORDS)], cause, NO_TUNNEL_WORDS)
  const builtIn = facts.kind === 'integration' ? undefined : BUILT_IN_TUNNEL_ID[facts.kind]
  const carrier = builtIn === undefined ? rows.find((row) => !row.builtIn && row.state === 'on') : rows.find((row) => row.id === builtIn)
  if (carrier === undefined || carrier.turnedOff !== undefined) return pathOf([causeChip(cause, true), missChip(NO_TUNNEL_ON_WORDS)], cause, NO_TUNNEL_ON_WORDS)
  if (carrier.health.status === 'failing') {
    const why = `${carrier.name} is failing`
    return pathOf([causeChip(cause, true), stepChip(carrier, 'step', false), missChip(why)], cause, why)
  }
  const end: PathChip = { look: 'answer', mark: { kind: 'glyph', glyph: 'done' }, text: TUNNEL_CARRIES_WORDS, title: `${carrier.name}: ${TUNNEL_CARRIES_WORDS}`, lit: false }
  return pathOf([causeChip(cause, true), stepChip(carrier, 'first', true), end], cause, `${carrier.name}, ${TUNNEL_CARRIES_WORDS}`)
}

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

/** A loader of the load order, as the Loading page's path reads it: the registry's row and the mode the person gave it. */
export interface LoadStep {
  readonly name: string
  readonly mode: LoadMode
  readonly icon?: string
  readonly iconUrl?: string
}

/**
 * The path of a name opened: every loader in the person's order, one that is Off skipped, and the first that is On (or asks first)
 * as the one that loads it. A name has no sample here: the cause reads for any name.
 */
export function loadingPath (steps: readonly LoadStep[]): RequestPath {
  const rows = steps.map((step): PathRow => ({
    name: step.name,
    state: step.mode,
    ...(step.icon === undefined ? {} : { icon: step.icon }),
    ...(step.iconUrl === undefined ? {} : { iconUrl: step.iconUrl })
  }))
  return orderedPath({ glyph: 'request', pre: 'You open', text: 'a name' }, rows, 'loaded by')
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

/**
 * The path of a standard's code, which a switch turns on or off: the cause, the switch, and whether the code can be asked for. A
 * standard defines a code without answering it, so the end of its path says the code can be asked for, never that anything answered.
 */
export function standardPath (code: string, on: boolean): RequestPath {
  const cause: PathCause = { glyph: 'request', pre: 'A site asks for', ...mono(code) }
  const state = on ? 'on' : 'off'
  const step: PathChip = { look: on ? 'first' : 'skipped', mark: { kind: 'glyph', glyph: 'power' }, text: state, title: `${code} is ${state}`, lit: on }
  const end: PathChip = on
    ? { look: 'answer', mark: { kind: 'glyph', glyph: 'done' }, text: 'can be asked for', title: `${code} can be asked for`, lit: false }
    : missChip('refused')
  return pathOf([causeChip(cause, true), step, end], cause, on ? 'it is on, so it can be asked for' : 'it is off, so the request is refused')
}

/** The host of a site's address, as a person reads it; the address itself when it is not one. */
function siteOf (origin: string): string {
  try {
    return new URL(origin).host
  } catch {
    return origin
  }
}

type CauseOf = (group: IntegrationGroup) => PathCause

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
    done: () => TUNNEL_CARRIES_WORDS,
    none: NO_TUNNEL_ON_WORDS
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
  }
}

/**
 * The path of a link scheme: the click, the choice the person made for the scheme, and what the choice makes happen. It reads the choice
 * main sends on the group (`linkChoice`), so the three choices read the same whatever rows the scheme holds: Ask each time asks where to
 * open the link, Open through Orivon opens it in the integration that takes it (a miss when none does, or Orivon turned it off), and
 * Don't open through Orivon hands it to the system's app.
 */
export function linkSchemePath (snapshot: Snapshot, group: IntegrationGroup): RequestPath {
  const cause: PathCause = { glyph: 'link', pre: 'You click a', ...mono(`${group.key}:`), post: 'link' }
  const choice = currentChoice(group)
  const name = CHOICE_NAMES[choice]
  const opener = choice === 'orivon' ? openerFor(snapshot, group) : undefined
  const open = opener !== undefined && opener.turnedOff === undefined
  const stuck = choice === 'orivon' && !open
  const chosen: PathChip = {
    look: stuck ? 'step' : 'first',
    mark: choice === 'ask' ? { kind: 'glyph', glyph: 'ask' } : choice === 'system' ? { kind: 'glyph', glyph: 'system' } : { kind: 'row', name: 'Orivon', icon: 'orivon' },
    text: name,
    title: `${name} for ${group.key}:`,
    lit: !stuck
  }
  let end: PathChip
  let outcome: string
  if (choice === 'ask') {
    outcome = 'asks you where to open it'
    end = { look: 'answer', mark: { kind: 'glyph', glyph: 'ask' }, text: outcome, title: `${name}: ${outcome}`, lit: false }
  } else if (choice === 'system') {
    outcome = 'opens in your system\'s app'
    end = { look: 'answer', mark: { kind: 'glyph', glyph: 'system' }, text: outcome, title: `${name}: ${outcome}`, lit: false }
  } else if (opener !== undefined && open) {
    outcome = `opens in ${opener.name}`
    end = { look: 'answer', mark: markOf(opener), text: outcome, title: `${opener.name} opens ${group.key}: links`, lit: false }
  } else {
    outcome = opener === undefined ? 'no integration opens it' : `${opener.name} was turned off by Orivon`
    end = missChip(outcome)
  }
  return { chips: [causeChip(cause, true), chosen, end], words: `${chipWords(cause)}, ${name}, so ${stuck ? outcome : `it ${outcome}`}.` }
}

/**
 * The path of one group of a list, or null for a group that has none: an additive group (every row that is on is available, so
 * nothing is a path), and the types whose pages draw their own (Search, Standards, Scores, Loading). The rows are the group's own,
 * then the rows stored under another key that serve it, in the order the list draws them.
 */
export function pathOfGroup (snapshot: Snapshot, group: IntegrationGroup): RequestPath | null {
  if (group.type === 'link-scheme') return linkSchemePath(snapshot, group)
  const rows = [...rowsOf(snapshot, group), ...servedRowsOf(snapshot, group)]
  if (group.kind === 'ordered') {
    const cause = ORDERED_CAUSES[group.type]
    return cause === undefined ? null : orderedPath(cause(group), rows)
  }
  if (group.kind === 'exclusive') {
    const words = EXCLUSIVE_WORDS[group.type]
    if (words === undefined) return null
    if (group.type === 'tunnel' && group.key === BROWSER_TUNNEL_GROUP) return browserTunnelPath(snapshot, rows)
    return exclusivePath(words.cause(group), chosenRow(rows), words, snapshot)
  }
  return null
}

/** What a path ends in when no provider is on: Orivon checks Levels 1 and 2 on this computer, and Levels 3 and 4 come only from a provider. */
export const NO_VERDICT_WORDS = "only Orivon's own checks, up to Level 2"

/**
 * The path of the Scores page: a site is opened, the provider that is on judges it, and the address shows the mark it gives. With
 * mixing off only the first provider that is on is asked; with it on every provider that is on is, in the person's order, and the first
 * that answers sets the level. With none on nothing judges the site. The verdict is not the page's to know, so the strip ends in
 * the words "the mark it gives", never a mark. `rows` are the Web3 Score providers in order; `mixing` is `Snapshot.scoreMix`.
 */
export function scoresPath (rows: readonly IntegrationRow[], mixing: boolean): RequestPath {
  const cause: PathCause = { glyph: 'request', pre: 'You open', text: 'a site' }
  const asked = rows.filter(isTried)
  const used = mixing ? asked : asked.slice(0, 1)
  if (used.length === 0) return pathOf([causeChip(cause, true), missChip(NO_VERDICT_WORDS)], cause, NO_VERDICT_WORDS)
  const chips: PathChip[] = [causeChip(cause, true), ...used.map((row, at) => stepChip(row, at === 0 ? 'first' : 'step', true))]
  const shows: PathChip = { look: 'answer', mark: { kind: 'glyph', glyph: 'shield' }, pre: 'shows', text: 'the mark it gives', title: 'The address shows the mark the provider gives', lit: false }
  const names = used.map((row) => row.name)
  const outcome = names.length === 1
    ? `${names[0] ?? ''} judges it and the address shows the mark it gives`
    : `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''} are asked, and the first that answers sets the mark the address shows`
  return pathOf([...chips, shows], cause, outcome)
}
