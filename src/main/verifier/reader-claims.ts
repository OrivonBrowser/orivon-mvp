// What main believes of the providers the verifier host says a name was proved through, and of the row that gave the name's records. The host is a process main treats as one that may lie, and
// `provedBy` on a record or an address answer is its word of which providers a name resolver's own reads went through: it is how those providers' ratings reach a page's level (a chain step's
// `answeredBy` is the host's word of a node it read itself, and is checked for form only). Main holds the word it gave the host itself, at each reply to a resolver's call
// (`createRepliedReaders`), per name and per row of the person's order that answered it. The row alone says whose rating a page is held to, so a mount whose records an integration
// gave and that names no row is refused whole (`creditsUnaskedRow`), whatever main has forgotten: an honest host always names the row, and holding such a record as proved by a provider nobody
// rated would show the page at Level 2 above a row rated Level 1. So is a mount that names a row main gave no reply for on that name, while main holds the reply it gave for every name and,
// past the bound, while main still holds some reply for that name, since an eviction drops a whole name and a name main holds was not forgotten. A `provedBy` that
// names a provider main gave no reply for, on the name it was asked about, is held as the provider nobody can name (`UNNAMED_READER`), which is rated as no provider is. A host that names the
// real row and readers of its resolver loses nothing while main keeps its name; past `MAX_REPLIED_NAMES` names the oldest is forgotten, and a mount that names a row for a name main holds no
// reply for may then be for a forgotten name, so it is held instead of refused: its providers as `UNNAMED_READER`, and its row replaced by `UNREPLIED_ROW`, which shows the page at Level 1 at
// most. The row it named is checked for its form only, so a host that made it up, or named the best-rated row there is, would otherwise lift the page above the row that answered. The bound is
// a residual that a host or a page can reach on its own: the host chooses the names its calls are made on behalf of, and a page that loads about 1,025 names has each of them noted as the
// name of its load. After that, a name main forgot is held at Level 1, not refused, whichever row it names, and so is any name main never noted: an open tab whose name was dropped shows Level 1
// at its next check, even over a row rated Level 4, though only the level shown drops. The bound trades that for a page that still loads, lower, after a long run.

import type { NameOutcome } from '../../protocols/name-outcome.js'
import { UNNAMED_READER, UNREPLIED_ROW } from '../../protocols/verifier-host/protocol.js'
import type { HostRequest, SiteProvenance } from '../../protocols/verifier-host/protocol.js'

/** The most names whose replies are kept: a name past it is read as one main replied nothing for, which holds its page as proved by a provider nobody rated, and at Level 1 at most when a row is named. */
export const MAX_REPLIED_NAMES = 1024

/** What main replied to the calls to name resolvers, since the host was started. */
export interface RepliedReaders {
  /** Notes that the row of the person's order that `row` is the handle of answered a call about `name`, with the handles of the providers the reply named (none when it named none). */
  readonly note: (name: string, row: string, handles: readonly string[]) => void
  /**
   * The handles main replied with for `name` over the row `row`, empty when the reply named none; undefined when main gave that row no reply for the name. With no `row`, the handles of
   * every row that answered the name (an address outcome carries no row), undefined when none did.
   */
  readonly of: (name: string, row?: string) => ReadonlySet<string> | undefined
  /** Whether a name has left for the bound since the host started: a name main has no reply for may be one of them. */
  readonly bounded: () => boolean
  /** The host is gone: nothing a later one says is judged by what main said to this one. */
  readonly clear: () => void
}

/** What a host's reply is held to: `of` and `bounded` of `RepliedReaders`. */
export type RepliedClaims = Pick<RepliedReaders, 'of' | 'bounded'>

/** Nothing: every claim of the host is held. */
export const NO_REPLIES: RepliedClaims = { of: () => undefined, bounded: () => false }

export function createRepliedReaders (): RepliedReaders {
  const byName = new Map<string, Map<string, Set<string>>>()
  let reachedBound = false
  return {
    note (name, row, handles) {
      const rows = byName.get(name) ?? new Map<string, Set<string>>()
      const held = rows.get(row) ?? new Set<string>()
      for (const handle of handles) held.add(handle)
      rows.set(row, held)
      // Deleted and set again, so that the name asked about last is the last to leave.
      byName.delete(name)
      byName.set(name, rows)
      if (byName.size > MAX_REPLIED_NAMES) {
        const oldest = byName.keys().next()
        if (oldest.done !== true) byName.delete(oldest.value)
        reachedBound = true
      }
    },
    of (name, row) {
      const rows = byName.get(name)
      if (rows === undefined) return undefined
      if (row !== undefined) return rows.get(row)
      return new Set([...rows.values()].flatMap((handles) => [...handles]))
    },
    bounded: () => reachedBound,
    clear: () => { byName.clear(); reachedBound = false }
  }
}

/**
 * Whether the host's reply to `request` credits a record an integration gave to no row, or to a row main gave no reply for on the name asked, where main would hold the reply: the row is what
 * a page's rating is borrowed from, and an honest host names the row whose reply it read. Refused whole, never held, since a page held to no row would be rated as an unrated provider is,
 * which is above a row rated lower. A mount that names no row is refused whether or not main has forgotten names, since the host can make main forget them. A named row main gave no reply
 * for is refused while main holds every reply, and past the bound while main still holds the name (an eviction drops a whole name); for a name main holds nothing for, past the bound, it
 * may be a forgotten one and the mount is held at Level 1 instead. A record no integration gave names no row.
 */
export function creditsUnaskedRow (request: HostRequest, value: unknown, claims: RepliedClaims): boolean {
  if ((request.kind !== 'mount' && request.kind !== 'provenance') || typeof value !== 'object' || value === null) return false
  const mount = value as SiteProvenance
  if (!mount.pointers.some((step) => step.step === 'contenthash' && step.provenance.via === 'integration')) return false
  if (mount.nameRow === undefined) return true
  if (claims.of(request.host, mount.nameRow) !== undefined) return false
  return !claims.bounded() || claims.of(request.host) !== undefined
}

/** The name a request asks the host about, when its reply may carry a `provedBy`: a mount, the provenance of one, and the outcome of a host. */
export function nameAskedOf (request: HostRequest): string | undefined {
  return request.kind === 'mount' || request.kind === 'provenance' || request.kind === 'name-outcome' ? request.host : undefined
}

/** The form of a handle and no more of it: its first letter and as many placeholders as it has other characters, for a log line that names no provider. */
export const handleForm = (handle: string): string => `${handle.slice(0, 1)}${'x'.repeat(handle.length - 1)}`

/** Why a claim of the host was held: a handle main gave no reply for, or a record credited to no row main replied for. `bounded`: main keeps no reply for the name and has forgotten names since the host started, so the name may be a forgotten one and the host truthful. */
export type Unreplied = { readonly kind: 'handle', readonly handle: string, readonly bounded: boolean } | { readonly kind: 'row', readonly bounded: boolean }

/** Told each claim of the host that was held, so main can log it once. */
export type UnrepliedSaid = (what: Unreplied) => void

/** `handles` with each one main gave no reply for, on this name, replaced by the provider nobody can name, and none listed twice. */
function held (handles: readonly string[], replied: ReadonlySet<string> | undefined, bounded: boolean, said: UnrepliedSaid): readonly string[] {
  const kept = new Set<string>()
  for (const handle of handles) {
    if (replied?.has(handle) === true) { kept.add(handle); continue }
    said({ kind: 'handle', handle, bounded: bounded && replied === undefined })
    kept.add(UNNAMED_READER)
  }
  return [...kept]
}

const sameList = (one: readonly string[], other: readonly string[]): boolean => one.length === other.length && one.every((handle, at) => handle === other[at])

/**
 * The mount with the `provedBy` of each record a name resolver gave held to what main replied with; the same object when none changes. A record of a mount that names no row, or a row main gave
 * no reply for on this name, is held to the provider nobody can name whether or not it names a provider, and past the bound the mount's row becomes `UNREPLIED_ROW`: the row is what a page's
 * rating is borrowed from, and a row main has no reply for lends none.
 */
function mountHeld (mount: SiteProvenance, name: string, claims: RepliedClaims, said: UnrepliedSaid): SiteProvenance {
  const replied = mount.nameRow === undefined ? undefined : claims.of(name, mount.nameRow)
  const bounded = claims.bounded()
  let changed = false
  let unreplied = false
  const pointers = mount.pointers.map((step) => {
    if (step.step !== 'contenthash' || step.provenance.via !== 'integration') return step
    const given = step.provenance.provedBy
    if (replied === undefined) {
      unreplied = bounded
      if (given !== undefined && sameList(given, [UNNAMED_READER])) return step
      said({ kind: 'row', bounded: bounded && mount.nameRow !== undefined })
      changed = true
      return { ...step, provenance: { ...step.provenance, provedBy: [UNNAMED_READER] } }
    }
    if (given === undefined) return step
    const provedBy = held(given, replied, bounded, said)
    if (sameList(provedBy, given)) return step
    changed = true
    return { ...step, provenance: { ...step.provenance, provedBy } }
  })
  // Past the bound the row it names, if any, is one main has no reply for, and may be made up: no rating of it applies, and the page is shown at Level 1 at most.
  const named = unreplied && mount.nameRow !== UNREPLIED_ROW ? { ...mount, nameRow: UNREPLIED_ROW } : mount
  return changed ? { ...named, pointers } : named
}

/**
 * The reply of the host to `request`, with the `provedBy` it names held to what main replied with for the name the request asks about (`nameAskedOf`), and for the row the mount names. The reply
 * of any other kind, and an address outcome that names none, are returned as they are. An outcome carries no row, so it is held to the readers of every row that answered the name.
 */
export function heldToReplied<T> (request: HostRequest, value: T, claims: RepliedClaims, said: UnrepliedSaid): T {
  const name = nameAskedOf(request)
  if (name === undefined || typeof value !== 'object' || value === null) return value
  if (request.kind === 'name-outcome') {
    const outcome = value as unknown as NameOutcome
    if (outcome.kind !== 'address' || outcome.provedBy === undefined) return value
    const provedBy = held(outcome.provedBy, claims.of(name), claims.bounded(), said)
    return (sameList(provedBy, outcome.provedBy) ? value : { ...outcome, provedBy }) as unknown as T
  }
  return mountHeld(value as unknown as SiteProvenance, name, claims, said) as unknown as T
}
