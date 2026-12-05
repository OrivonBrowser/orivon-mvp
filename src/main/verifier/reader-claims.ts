// What main believes of the providers the verifier host says a name was proved through. The host is a process main treats as one that may lie, and `provedBy` on a record or
// an address answer is its word of which providers a name resolver's own reads went through: it is the one place those providers' ratings reach a page's level. Main
// holds the word it gave the host itself, at each reply to a resolver's call (`createRepliedReaders`), and a `provedBy` that names a provider main gave no reply for, on the name it
// was asked about, is held as the provider nobody can name (`UNNAMED_READER`), which is rated as no provider is. A host that names its resolver's real readers loses nothing.

import type { NameOutcome } from '../../protocols/name-outcome.js'
import { UNNAMED_READER } from '../../protocols/verifier-host/protocol.js'
import type { HostRequest, SiteProvenance } from '../../protocols/verifier-host/protocol.js'

/** The most names whose readers are kept: a name past it is read as one main replied nothing for, which holds its page lower and never higher. */
const MAX_NAMES = 1024

/** The handles main replied with to the calls to name resolvers about a name, since the host was started. */
export interface RepliedReaders {
  /** Notes the handles of the reply to a call about `name`; a reply that named none notes nothing. */
  readonly note: (name: string, handles: readonly string[]) => void
  /** The handles main replied with for `name`; undefined when it replied with none. */
  readonly of: (name: string) => ReadonlySet<string> | undefined
  /** The host is gone: nothing a later one says is judged by what main said to this one. */
  readonly clear: () => void
}

export function createRepliedReaders (): RepliedReaders {
  const byName = new Map<string, Set<string>>()
  return {
    note (name, handles) {
      if (handles.length === 0) return
      const held = byName.get(name) ?? new Set<string>()
      // Deleted and set again, so that the name asked about last is the last to leave.
      byName.delete(name)
      for (const handle of handles) held.add(handle)
      byName.set(name, held)
      if (byName.size > MAX_NAMES) {
        const oldest = byName.keys().next()
        if (oldest.done !== true) byName.delete(oldest.value)
      }
    },
    of: (name) => byName.get(name),
    clear: () => { byName.clear() }
  }
}

/** The name a request asks the host about, when its reply may carry a `provedBy`: a mount, the provenance of one, and the outcome of a host. */
export function nameAskedOf (request: HostRequest): string | undefined {
  return request.kind === 'mount' || request.kind === 'provenance' || request.kind === 'name-outcome' ? request.host : undefined
}

/** The form of a handle and no more of it: its first letter and as many placeholders as it has other characters, for a log line that names no provider. */
export const handleForm = (handle: string): string => `${handle.slice(0, 1)}${'x'.repeat(handle.length - 1)}`

/** What a request that names its reader is answered with: the handles the host named that main gave no reply for. */
export type UnrepliedSaid = (handle: string) => void

/** `handles` with each one main gave no reply for, on this name, replaced by the provider nobody can name, and none listed twice. */
function held (handles: readonly string[], replied: ReadonlySet<string> | undefined, said: UnrepliedSaid): readonly string[] {
  const kept = new Set<string>()
  for (const handle of handles) {
    if (replied?.has(handle) === true) { kept.add(handle); continue }
    said(handle)
    kept.add(UNNAMED_READER)
  }
  return [...kept]
}

const sameList = (one: readonly string[], other: readonly string[]): boolean => one.length === other.length && one.every((handle, at) => handle === other[at])

/** The mount with the `provedBy` of each record a name resolver gave held to what main replied with; the same object when none changes. */
function mountHeld (mount: SiteProvenance, replied: ReadonlySet<string> | undefined, said: UnrepliedSaid): SiteProvenance {
  let changed = false
  const pointers = mount.pointers.map((step) => {
    if (step.step !== 'contenthash' || step.provenance.via !== 'integration' || step.provenance.provedBy === undefined) return step
    const provedBy = held(step.provenance.provedBy, replied, said)
    if (sameList(provedBy, step.provenance.provedBy)) return step
    changed = true
    return { ...step, provenance: { ...step.provenance, provedBy } }
  })
  return changed ? { ...mount, pointers } : mount
}

/**
 * The reply of the host to `request`, with the `provedBy` it names held to the readers main replied with for the name the request asks about (`nameAskedOf`). The reply of any
 * other kind, and a reply that names none, are returned as they are. `said` is told each handle that was held, so main can log it once.
 */
export function heldToReplied<T> (request: HostRequest, value: T, repliedOf: (name: string) => ReadonlySet<string> | undefined, said: UnrepliedSaid): T {
  const name = nameAskedOf(request)
  if (name === undefined || typeof value !== 'object' || value === null) return value
  const replied = repliedOf(name)
  if (request.kind === 'name-outcome') {
    const outcome = value as unknown as NameOutcome
    if (outcome.kind !== 'address' || outcome.provedBy === undefined) return value
    const provedBy = held(outcome.provedBy, replied, said)
    return (sameList(provedBy, outcome.provedBy) ? value : { ...outcome, provedBy }) as unknown as T
  }
  return mountHeld(value as unknown as SiteProvenance, replied, said) as unknown as T
}
