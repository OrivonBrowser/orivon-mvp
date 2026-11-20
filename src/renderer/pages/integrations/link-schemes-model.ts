// What the Link schemes page works out from the registry, with no DOM: each scheme with the choice its links have now, the three choices
// the person picks between and the words each carries, and the integration that opens the links when the choice is Open through Orivon.
// Main decides what a scheme's links do (`linkChoice` on the group, `setLinkChoice`); this reads it back. Pure over the snapshot.
import { groupsOf, rowsOf } from './model.js'
import type { IntegrationGroup, IntegrationRow, Snapshot } from './types.js'

/** What a scheme's links do: the browser asks each time, an integration inside Orivon opens them, or they go straight to the system's app. */
export type LinkChoiceId = 'ask' | 'orivon' | 'system'

/** The three choices, in the order the page lists them. */
export const CHOICE_IDS: readonly LinkChoiceId[] = ['ask', 'orivon', 'system']

/**
 * The person's words for each choice. The built-in rows of main's `builtins/link-schemes.ts` carry two of them as their names, and a unit
 * test holds this copy equal to main's, because a page imports types, never values, from main.
 */
export const CHOICE_NAMES: Readonly<Record<LinkChoiceId, string>> = {
  ask: 'Ask each time',
  orivon: 'Open through Orivon',
  system: 'Don\'t open through Orivon'
}

/** Why the choice Open through Orivon cannot be picked, said with the scheme as the page writes it (`magnet:`). */
export const noOpenerWords = (label: string): string => `No integration opens ${label} links yet`

/** What each scheme the browser routes opens, in a person's words; any other scheme is described by its name. */
const SCHEME_WORDS: Readonly<Record<string, string>> = {
  magnet: 'Links that start a file download from a peer-to-peer network.',
  bitcoin: 'Links that ask for a Bitcoin payment.',
  nostr: 'Links to a Nostr profile or post.',
  mailto: 'Links that start an email.'
}

/** What a scheme's links open, under "What it opens". */
export const schemeWords = (scheme: string): string => Object.hasOwn(SCHEME_WORDS, scheme) ? SCHEME_WORDS[scheme] as string : `Links that begin with ${scheme}:`

/** One scheme of the list at the left. */
export interface SchemeLine {
  readonly group: IntegrationGroup
  readonly scheme: string
  /** The scheme as a person writes it: `magnet:`. */
  readonly label: string
  readonly choice: LinkChoiceId
}

/** The choice and the openers a group has; a group main sent with none asks each time and has nothing that opens it. */
const choiceOf = (group: IntegrationGroup): NonNullable<IntegrationGroup['linkChoice']> => group.linkChoice ?? { current: 'ask', openers: [] }

/** The choice `group`'s links have now. */
export const currentChoice = (group: IntegrationGroup): LinkChoiceId => choiceOf(group).current

/** The schemes of the page, in the order main listed them. */
export function schemeLines (snapshot: Snapshot): readonly SchemeLine[] {
  return groupsOf(snapshot, 'link-scheme').map((group) => ({ group, scheme: group.key, label: `${group.key}:`, choice: currentChoice(group) }))
}

/** How many schemes the type holds: the number the page and the index show, a scheme being what a person chooses for. */
export const schemeCount = (snapshot: Snapshot): number => groupsOf(snapshot, 'link-scheme').length

/** The scheme the address names, or the first one when it names none or one that is gone. */
export const chosenLine = (lines: readonly SchemeLine[], wanted: string | undefined): SchemeLine | undefined => lines.find((line) => line.scheme === wanted) ?? lines[0]

/** The integrations that can open the group's links inside Orivon, in the order main listed them. A row the page no longer holds is left out. */
export function openersOf (snapshot: Snapshot, group: IntegrationGroup): IntegrationRow[] {
  return choiceOf(group).openers.flatMap((opener) => snapshot.rows.filter((row) => row.id === opener.id && row.key === opener.key))
}

/**
 * The integration that opens the group's links: the row in use when the choice is Open through Orivon, and otherwise the one that would
 * open them if the person chose it (the first, as `setLinkChoice` takes it when no id is named). None when nothing can.
 */
export function openerFor (snapshot: Snapshot, group: IntegrationGroup): IntegrationRow | undefined {
  if (choiceOf(group).current === 'orivon') return rowsOf(snapshot, group).find((row) => row.state === 'on') ?? openersOf(snapshot, group)[0]
  return openersOf(snapshot, group)[0]
}

/**
 * The choice a scheme starts with, the one carrying "Default": what the first built-in row of its group stands for. A scheme whose first
 * built-in is the browser's own opener (the payment sheet of `bitcoin:`) opens through Orivon, and one with no built-in asks.
 */
export function defaultChoice (rows: readonly IntegrationRow[]): LinkChoiceId {
  const first = rows.find((row) => row.builtIn)
  if (first === undefined || first.name === CHOICE_NAMES.ask) return 'ask'
  return first.name === CHOICE_NAMES.system ? 'system' : 'orivon'
}

/** One of the three choices, as the radio group draws it. */
export interface ChoiceOption {
  readonly id: LinkChoiceId
  readonly name: string
  /** What the next link of the scheme does if this is chosen. */
  readonly words: string
  readonly checked: boolean
  /** Open through Orivon, with nothing that can open the scheme. */
  readonly disabled: boolean
  readonly isDefault: boolean
}

/** What the next link of `label`'s scheme does under each choice. */
function optionWords (label: string, id: LinkChoiceId, openable: boolean): string {
  switch (id) {
    case 'ask': return `The next ${label} link asks first, offering each site that opens such links, then Open with your system's app, then Cancel.`
    case 'system': return `The next ${label} link goes straight to your system's app, without asking.`
    case 'orivon': return openable ? `The next ${label} link opens in the integration below.` : noOpenerWords(label)
  }
}

/** The three choices of `line`, in order. */
export function optionsOf (snapshot: Snapshot, line: SchemeLine): readonly ChoiceOption[] {
  const openable = openersOf(snapshot, line.group).length > 0
  const asked = defaultChoice(rowsOf(snapshot, line.group))
  return CHOICE_IDS.map((id) => ({
    id,
    name: CHOICE_NAMES[id],
    words: optionWords(line.label, id, openable),
    checked: id === line.choice,
    disabled: id === 'orivon' && !openable,
    isDefault: id === asked
  }))
}

/** The line under the radio group: what happens to a link now. */
export function footWords (choice: LinkChoiceId): string {
  switch (choice) {
    case 'ask': return 'The browser asks each time, so nothing opens until you pick.'
    case 'orivon': return 'The integration opens the link inside Orivon, without asking.'
    case 'system': return 'The link leaves Orivon and opens in your system\'s app, without asking.'
  }
}

/** The heading over the radio group. */
export const groupLabel = (label: string): string => `When a ${label} link is clicked`

/** What a screen reader hears for a radio: the choice, the scheme and, for the one that cannot be picked, why. */
export const optionLabel = (label: string, option: ChoiceOption): string => `${option.name} for ${label}${option.disabled ? ', not available yet' : ''}`

/** What a screen reader hears when a scheme is picked from the list. */
export const lineLabel = (line: SchemeLine): string => `${line.label}, ${CHOICE_NAMES[line.choice]}`

/**
 * The index of the choice an arrow key moves to from `from`, stepping `delta` and wrapping, past a choice that cannot be picked. `from` when
 * nothing else can be.
 */
export function nextChoice (options: readonly ChoiceOption[], from: number, delta: 1 | -1): number {
  let at = from
  for (let step = 0; step < options.length; step++) {
    at = (at + delta + options.length) % options.length
    if (options[at]?.disabled === false) return at
  }
  return from
}
