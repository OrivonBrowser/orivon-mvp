// What the Nodes page works out from the registry, with no DOM: the codes listed under the kinds of node, the code the address chose,
// what each code line says of who answers it, and the words under the chosen code's providers. Pure over the rows the page holds.
import { groupsOf, rowsOf, runsOf, servedRowsOf } from './model.js'
import { isTried } from './path-model.js'
import type { IntegrationGroup, IntegrationRow, Snapshot } from './types.js'
import type { NodeKind } from '../../../standards/module-format.js'

/** The words a code line gives for a code no row serves. */
export const NOBODY_WORDS = 'Nobody provides this yet'
/** The words a code line gives for a code that has providers and none of them is on. */
export const NOTHING_ON_WORDS = 'Nothing is on'
/** The words a code line gives for a code whose providers that are on are all switched off by the person or by the run: they answer nothing. */
export const SWITCHED_OFF_WORDS = 'Switched off'

/** One code in the list at the left: what it is called, its code, and who answers a request for it. */
export interface CodeLine {
  readonly group: IntegrationGroup
  /** What the code is called: its module's title, or the code itself when the browser holds no module for it (an installed code). */
  readonly title: string
  readonly code: string
  /** The first provider that is on, which answers a request for the code. */
  readonly first: IntegrationRow | undefined
  /** The row whose mark the line wears: `first`, else the head of the order when every provider is off; undefined for a code with no provider. */
  readonly mark: IntegrationRow | undefined
  /** `first`'s name, or why nothing answers. */
  readonly answer: string
  /** The line as a screen reader says it: "Ether price, ETH_PRICE_0_1, answered by Chainlink prices". */
  readonly label: string
}

/** The codes of one kind of node, under its heading. */
export interface CodeRun {
  readonly kind: NodeKind | null
  readonly heading: string | null
  readonly lines: readonly CodeLine[]
}

/** Every provider of a group, as its path reads them: its own rows in the person's order, then the rows of other keys that serve it. */
export function providersOf (snapshot: Snapshot, group: IntegrationGroup): IntegrationRow[] {
  return [...rowsOf(snapshot, group), ...servedRowsOf(snapshot, group)]
}

/** The words that say who answers `rows`: the first one that is on and not switched off, else why none does. */
export function answerOf (rows: readonly IntegrationRow[]): { readonly first: IntegrationRow | undefined, readonly words: string } {
  const first = rows.find(isTried)
  if (first !== undefined) return { first, words: first.name }
  if (rows.length === 0) return { first: undefined, words: NOBODY_WORDS }
  return { first: undefined, words: rows.some((row) => row.switchedOff !== undefined && row.state !== 'off' && row.turnedOff === undefined) ? SWITCHED_OFF_WORDS : NOTHING_ON_WORDS }
}

/** The code line of `group`. */
export function lineOf (snapshot: Snapshot, group: IntegrationGroup): CodeLine {
  const providers = providersOf(snapshot, group)
  const { first, words } = answerOf(providers)
  const title = group.title ?? group.key
  return {
    group,
    title,
    code: group.key,
    first,
    mark: first ?? providers[0],
    answer: words,
    label: `${title}, ${group.key}, ${first === undefined ? words.toLowerCase() : `answered by ${words}`}`
  }
}

/** The codes of `type`, in the runs of one kind of node that main ordered them in, each run under the kind's heading. */
export function codeRuns (snapshot: Snapshot, type: IntegrationGroup['type']): readonly CodeRun[] {
  return runsOf(groupsOf(snapshot, type)).map((run) => ({
    kind: run.groups[0]?.nodeKind ?? null,
    heading: run.heading,
    lines: run.groups.map((group) => lineOf(snapshot, group))
  }))
}

/** The group the page shows: the one whose code the address names, else the first listed; undefined when no code is listed at all. */
export function chosenGroup (groups: readonly IntegrationGroup[], code: string | undefined): IntegrationGroup | undefined {
  return groups.find((group) => group.key === code) ?? groups[0]
}

/** How many providers a code has, said under the heading of the providers. */
export function countWords (count: number): string {
  return count === 0 ? 'No provider' : count === 1 ? 'One provider' : `${String(count)} providers`
}

/** The line under the providers: with one there is nothing to put in order; with several, how the order works and how to change it. */
export function footWords (count: number): string | null {
  if (count === 0) return null
  if (count === 1) return 'This code has one provider, so there is nothing to put in order. Turn it off and sites get no answer for it.'
  return 'The first provider that is on answers. Drag one by its grip, or press Alt and an arrow key on it, to put it higher or lower. One that is off is skipped.'
}
