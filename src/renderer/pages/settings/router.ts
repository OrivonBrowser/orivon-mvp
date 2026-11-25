// Which section a path names. A deep link is `orivon://settings/<section>`, so
// the address bar always says where the person is. A section with a body also
// owns what follows its name: that part, query and hash with it, is its `rest`.
import type { Section } from './model.js'

export interface Place {
  readonly section: Section
  /** The group heading to bring into view when the address was one of a section that is now a group of another: its old name. */
  readonly group: string | null
  /** What follows `/<section>` when the section has a body; empty for any other. */
  readonly rest: string
  /** The address this place should have, when the one asked for is not it. */
  readonly canonicalPath: string | null
}

/** The sections that are now a group of another: their addresses keep opening what they held. The section that holds their rows, and the group heading those rows sit under. */
const MOVED: Readonly<Record<string, { readonly section: string, readonly group: string }>> = {
  startup: { section: 'behavior', group: 'On start-up' },
  accessibility: { section: 'behavior', group: 'Accessibility' },
  tabs: { section: 'behavior', group: 'Tabs and windows' },
  content: { section: 'appearance', group: 'Spelling' }
}

/** The section an id names, and the group to show in it: an id that moved is looked up where its rows are now. */
export function sectionFor (id: string, sections: readonly Section[]): { readonly section: Section, readonly group: string | null } | undefined {
  const found = sections.find((section) => section.id === id)
  if (found !== undefined) return { section: found, group: null }
  const moved = Object.hasOwn(MOVED, id) ? MOVED[id] : undefined
  const holder = moved === undefined ? undefined : sections.find((section) => section.id === moved.section)
  return moved === undefined || holder === undefined ? undefined : { section: holder, group: moved.group }
}

/** `rest` as the end of an address: empty, or starting with `/`, `?` or `#`. */
export function restOf (rest: string): string {
  return rest === '' || '/?#'.includes(rest.charAt(0)) ? rest : `/${rest}`
}

export function pathFor (section: Section, rest = ''): string {
  return section.body === undefined ? `/${section.id}` : `/${section.id}${restOf(rest)}`
}

/** An unknown or empty path falls back to the first section, and says what its path should be. */
export function placeFor (pathname: string, sections: readonly Section[], search = '', hash = ''): Place {
  const first = sections[0]
  if (first === undefined) throw new Error('the Settings page has no sections')
  const trimmed = pathname.replace(/^\/+/, '')
  const cut = trimmed.indexOf('/')
  const id = cut === -1 ? trimmed : trimmed.slice(0, cut)
  const asked = sectionFor(id, sections)
  if (asked === undefined) return { section: first, group: null, rest: '', canonicalPath: pathFor(first) }
  const { section: found, group } = asked
  // A moved address keeps its hash (`/startup#home-url` still asks for that row); any other stray part of an address is dropped.
  if (found.body === undefined) return { section: found, group, rest: '', canonicalPath: group !== null ? `${pathFor(found)}${hash}` : pathname === pathFor(found) ? null : pathFor(found) }
  const rest = `${cut === -1 ? '' : trimmed.slice(cut)}${search}${hash}`
  const canonical = pathFor(found, rest)
  return { section: found, group, rest, canonicalPath: `${pathname}${search}${hash}` === canonical ? null : canonical }
}

/** The row an address ending `#<row id>` asks for. A section with a body owns its hash, so it asks for none. */
export function rowFromHash (section: Section, hash: string): string | null {
  if (section.body !== undefined) return null
  try {
    const id = decodeURIComponent(hash.slice(1))
    return id === '' ? null : id
  } catch {
    return null
  }
}
