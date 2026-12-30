// What Name resolution works out from the registry, with no DOM: which endings are drawn one under another, and which are listed together under the resolver that serves them. A
// registrar sells names under well over a hundred endings, and as many groups with the same rows would bury the others.
import { rowsOf } from './model.js'
import { OTHER_NAMES_GROUP } from './path-model.js'
import type { IntegrationGroup, IntegrationRow, Snapshot } from './types.js'

/** From this many endings on, the endings a resolver comes first for are listed together. */
export const TOGETHER_FROM = 9

/** The endings listed together under one resolver. */
export interface EndingSet {
  /** The resolver's row id, the same in every group of the set. */
  readonly id: string
  readonly name: string
  readonly groups: readonly IntegrationGroup[]
}

export interface NamesPage {
  /** The groups drawn whole, in the page's order, without the one of every other name. */
  readonly apart: readonly IntegrationGroup[]
  readonly sets: readonly EndingSet[]
  /** The group of every other name, which stays last. */
  readonly other: IntegrationGroup | undefined
}

/** The resolver asked first for an ending, on or off, so that a switch never moves the ending to another part of the page. */
const leaderOf = (snapshot: Snapshot, group: IntegrationGroup): IntegrationRow | undefined => rowsOf(snapshot, group).find((row) => row.engine !== true)

/** How the groups of Name resolution are laid out. */
export function namesPageOf (snapshot: Snapshot, groups: readonly IntegrationGroup[]): NamesPage {
  const sets = new Map<string, { name: string, groups: IntegrationGroup[] }>()
  for (const group of groups) {
    const leader = group.key === OTHER_NAMES_GROUP ? undefined : leaderOf(snapshot, group)
    if (leader === undefined) continue
    const set = sets.get(leader.id) ?? { name: leader.name, groups: [] }
    set.groups.push(group)
    sets.set(leader.id, set)
  }
  const together = [...sets].filter(([, set]) => set.groups.length >= TOGETHER_FROM).map(([id, set]): EndingSet => ({ id, name: set.name, groups: set.groups }))
  const listed = new Set(together.flatMap((set) => set.groups))
  return {
    apart: groups.filter((group) => group.key !== OTHER_NAMES_GROUP && !listed.has(group)),
    sets: together,
    other: groups.find((group) => group.key === OTHER_NAMES_GROUP)
  }
}

/** The ending a set shows whole: the one the address names, else its first. */
export const chosenOf = (set: EndingSet, ending: string | undefined): IntegrationGroup => set.groups.find((group) => group.key === ending) ?? set.groups[0] as IntegrationGroup

/** Whether every resolver of an ending is off, so that only Orivon, by DNS, is left to answer it. */
export const resolversOff = (snapshot: Snapshot, group: IntegrationGroup): boolean => rowsOf(snapshot, group).filter((row) => row.engine !== true).every((row) => row.state === 'off')
