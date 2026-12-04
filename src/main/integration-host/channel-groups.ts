// What a document may leave out of a code it provides. A code's functions come in groups (the standard's unit of grant and of risk): an implementation that gives every function of
// a group answers it, and one that gives none of it leaves the group to the next provider. A group given in part is no implementation of the group at all, so the code is refused whole.
// Pure: the channel (`channel.ts`) asks, the hub (`channel-hub.ts`) supplies the groups from the registry.
import type { StandardRegistryView } from '../../standards/registry.js'

/** The functions of each group of a code the document may answer, one list per group. Functions no group names are one list of their own: all of them or none. */
export type FunctionGroups = readonly (readonly string[])[]

/** The groups of `code` as far as `functionsOf` lets the document answer them. */
export function functionGroups (functionsOf: (code: string) => readonly string[], registry: Pick<StandardRegistryView, 'groupsFor' | 'functionsFor'>, code: string): FunctionGroups {
  const all = functionsOf(code)
  const named = new Set<string>()
  const groups: string[][] = []
  for (const group of registry.groupsFor(code)) {
    const own = registry.functionsFor(code, [group]).filter((name) => all.includes(name))
    if (own.length === 0) continue
    groups.push(own)
    for (const name of own) named.add(name)
  }
  const rest = all.filter((name) => !named.has(name))
  return rest.length === 0 ? groups : [...groups, rest]
}

/** What the browser makes of the functions a document says it lacks of a code. */
export type Judged =
  /** The code is answered, except for `left`: the functions of the groups the document left out whole. */
  | { readonly answered: true, readonly left: ReadonlySet<string> }
  /** The code is refused whole: a group is given in part, or nothing of the code is given. */
  | { readonly answered: false }

/** Judges `missing` against `groups`. A name that is no function of the code is a document that does not know the code it provides: the code is refused. */
export function judgeLacking (groups: FunctionGroups, missing: readonly string[]): Judged {
  const lacking = new Set(missing)
  const known = new Set(groups.flat())
  if ([...lacking].some((name) => !known.has(name))) return { answered: false }
  const left = new Set<string>()
  let given = 0
  for (const group of groups) {
    const absent = group.filter((name) => lacking.has(name))
    if (absent.length === 0) given += 1
    else if (absent.length === group.length) for (const name of group) left.add(name)
    else return { answered: false }
  }
  return given === 0 && groups.length > 0 ? { answered: false } : { answered: true, left }
}
