// What the forget sender holds for each host: the spaces it was handed, the ones it may hold data under, and for those the tag of the top-level site each was handed for. No Electron.

/** The tag of a keep handed for no site: those count together, in a share of their own. */
export const NO_SITE = ''

/** The spaces handed to one host of an integration, the oldest first: the ones it only read through, and the ones it may hold data under, each with the tag of the site it was handed for. */
export interface Held {
  readonly reads: Set<string>
  readonly keeps: Map<string, string>
  /** How many of `keeps` each site tag holds. */
  readonly perSite: Map<string, number>
}

/** What a ledger holds of the spaces handed, by `hostIdOf`: the part of its state `held` reads. */
export interface HandedRecords {
  readonly handed: Readonly<Record<string, readonly string[]>>
  readonly kept?: Readonly<Record<string, readonly string[]>>
  readonly sites?: Readonly<Record<string, Readonly<Record<string, string>>>>
}

export const newHeld = (): Held => ({ reads: new Set<string>(), keeps: new Map<string, string>(), perSite: new Map<string, number>() })

export function addKeep (spacesOf: Held, space: string, tag: string): void {
  spacesOf.keeps.set(space, tag)
  spacesOf.perSite.set(tag, (spacesOf.perSite.get(tag) ?? 0) + 1)
}

export function dropKeep (spacesOf: Held, space: string): boolean {
  const tag = spacesOf.keeps.get(space)
  if (tag === undefined) return false
  spacesOf.keeps.delete(space)
  const left = (spacesOf.perSite.get(tag) ?? 1) - 1
  if (left > 0) spacesOf.perSite.set(tag, left)
  else spacesOf.perSite.delete(tag)
  return true
}

/** The spaces handed to each host, by `hostIdOf`. */
export function held (state: HandedRecords | undefined): Map<string, Held> {
  const into = new Map<string, Held>()
  for (const [host, spaces] of Object.entries(state?.handed ?? {})) {
    const kept = new Set(state?.kept?.[host] ?? [])
    const spacesOf: Held = { ...newHeld(), reads: new Set(spaces.filter((space) => !kept.has(space))) }
    for (const space of kept) addKeep(spacesOf, space, state?.sites?.[host]?.[space] ?? NO_SITE)
    into.set(host, spacesOf)
  }
  // A host that holds a keep the handed list lost is still told of it.
  for (const [host, kept] of Object.entries(state?.kept ?? {})) {
    const spacesOf = into.get(host) ?? newHeld()
    for (const space of kept) if (!spacesOf.keeps.has(space)) addKeep(spacesOf, space, state?.sites?.[host]?.[space] ?? NO_SITE)
    into.set(host, spacesOf)
  }
  return into
}

export function owedFrom (records: Readonly<Record<string, readonly string[]>>): Map<string, Set<string>> {
  const into = new Map<string, Set<string>>()
  for (const [host, spaces] of Object.entries(records)) into.set(host, new Set(spaces))
  return into
}

export function dropOldest (spaces: Set<string>, max: number): void {
  while (spaces.size > max) spaces.delete(spaces.values().next().value as string)
}
