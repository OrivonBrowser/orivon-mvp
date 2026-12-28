// The namespaces of the name resolvers the packets this build lists add, and what the profile's record says of those packets. A namespace stays closed to the router until its
// resolver is added (`../verifier/pending-resolvers.ts`): a name under it opens nowhere and never reaches DNS. It is closed for every packet the record does not say was added
// (`PreinstallRecord.added`): one never tried, one a quit or a crash cut short, one refused, and one given up, whose tries are spent or whose starts were cut short five times in a row.
// Only an added packet opens its namespace, and the person's removal of it then hands the namespace to the engine row of `*`: the record keeps saying added, so a removal stays removed.
// A packet given up is tried again at the next start (`reopen`) and the report names it; each is told to the page with its state and its reason (`pending`), and the person may place the engine row
// above it in Name resolution (`place`), the one way to open the namespace before the packet is added. A private session adds nothing and reads no record of the profile, so it cannot tell a packet
// the person removed from one not added: it keeps every namespace closed, except where the registry it runs holds the packet's own row of that namespace, a row the person let into private windows, and then the registry says. A registry file that cannot be used makes the registry look empty, so
// the person's removal cannot be told from it either: while one is blocked no packet counts as added and every listed namespace stays closed, and so does the namespace of a packet a row this build keeps unread, or past the cap, may belong to. What a packet declares is what the build embedded for it
// (`listed.ts`), read from its checked manifest when the build made it, so a packet whose files fail their check at run time still closes its namespaces and says why. When the list itself cannot be made, `closedByBuild` closes every embedded namespace.
import { join } from 'node:path'
import { noteProblem } from '../diagnostics/problem-hook.js'
import { INTEGRATIONS_DIR } from '../integrations/stored-file.js'
import { createOwedList } from '../integrations/releases-owed.js'
import type { PendingPacket, PendingState } from '../verifier/pending-resolvers.js'
import type { ListedSite } from './listed.js'
import { REMOVED, createPreinstallRecord } from './record.js'
import { originOf } from '../integrations/install-entry-points.js'
import { checkSnapshot } from './snapshot.js'
import { listedFiles } from '../shipped-bundle/listed-files.js'
import { declaredNamespaces } from './namespaces.js'

/** A packet the record gives up: not added, and no try left. `outcome` is how its last try ended (`unreadable` when the record cannot be read), and `reason` says it in words. */
export interface GivenUp {
  readonly origin: string
  readonly namespaces: readonly string[]
  readonly outcome: string
  readonly reason: string
}

/** The file of the namespaces whose engine row the person placed above the resolver's row (`place`), beside the registry. */
export const ENGINE_PLACED_FILE = 'engine-placed-namespaces.json'
const PLACED_WORDS = { store: 'engine-placed-namespaces', what: 'The namespaces the engine row was placed above a name resolver for', file: ENGINE_PLACED_FILE, maxEntry: 64 }

/** A code the record holds for a refusal, as the browser wrote it: letters, digits and a few separators, so a file edited by hand never puts other text on a page. */
const CODE = /^[a-z0-9:_.-]{1,64}$/

/** What a packet the record says was added stands as while a file of the registry cannot be used. */
const UNREADABLE_WORDS = 'the list of integrations this profile added cannot be used'

/** What a packet stands as when the list of the packets not added could not be made: nothing says it was added. */
const UNKNOWN_WORDS = 'the browser could not tell whether it was added'

/** How a packet that is not added stands, from the record's last outcome (`undefined` when none can be read), in the words that follow "not added (". Never more than a code the browser wrote. */
export function reasonOf (outcome: string | undefined): string {
  if (outcome === undefined) return 'the record of what this profile added cannot be read'
  if (outcome === 'cancelled') return 'adding it was cancelled'
  if (outcome === 'started' || outcome.startsWith('started-') || outcome === 'refused-interrupted') return 'the browser stopped while adding it'
  if (outcome === 'refused-no-files') return 'this build carries none of its files'
  if (outcome === 'refused-other-files') return 'its files are not the ones this build lists'
  if (outcome === 'refused-error') return 'it could not be installed'
  if (outcome === REMOVED) return 'it was not added again, since the record of what was added was lost'
  const code = outcome.startsWith('refused-') ? outcome.slice('refused-'.length) : ''
  return CODE.test(code) ? `its install was refused: ${code}` : 'it has not been added'
}

export interface ResolverPackets {
  /** The namespaces kept closed now: those of every listed packet the record does not say was added, and in a private session those of every listed packet whose own row the registry does not hold. */
  readonly closed: () => Promise<readonly string[]>
  /** Every packet that declares a namespace and that the record does not say was added, one for each namespace, with where it stands and why: the rows Name resolution shows. In a private session each is `private`. */
  readonly pending: () => Promise<readonly PendingPacket[]>
  /** The packets that declare a namespace and that the record gives up; none in a private session, which reads no record. */
  readonly givenUp: () => Promise<readonly GivenUp[]>
  /** Whether `origin` is a packet the person may ask to add again: it declares a namespace, the record does not say it was added, and the session adds packets. */
  readonly canTryAgain: (origin: string) => Promise<boolean>
  /** Records that the person placed the engine row above the resolver's row of `namespace` (`first`) or took it back. False when `namespace` is none a packet declares, in a private session (which writes nothing), or when the file could not be written. */
  readonly place: (namespace: string, first: boolean) => Promise<boolean>
  /** Whether a packet given up is tried again at each start: true for a packet that declares a namespace, in a session that adds packets. */
  readonly retriedAtStart: (origin: string) => Promise<boolean>
  /** Gives each packet that declares a namespace and that the record gives up (only `only`, when given; else not one written as removed that the registry holds no row of) a fresh run of tries; the origins it did so for. It reads no file when no packet is given up, and writes nothing in a private session. */
  readonly reopen: (only?: string) => Promise<readonly string[]>
}

/** What the pre-install reads of the registry of integrations. */
export interface PacketsRegistry {
  /** Whether the registry cannot show if the packet of `origin` has a row: a file of it cannot be used, or a row it keeps unread or past the cap may be the packet's. The absence of a row is then no removal, and the packet does not count as added. */
  readonly blocked: (origin: string) => boolean
  /** Whether the registry holds an installed name resolver row of the site `origin` for `namespace`. In a private session the registry holds the rows the person let into private windows. */
  readonly holds: (origin: string, namespace: string) => boolean
}

/**
 * The namespaces `listed` declares for the integrations its listing names, `*` left out: it is the group of every other name, which the engine row always holds. The build's own list stands
 * for a packet; only a site a test hands in by folder, which carries none, is read from its checked files.
 */
async function namespacesOf ({ site, read, namespaces }: ListedSite): Promise<readonly string[]> {
  if (namespaces !== undefined) return namespaces
  if (read === undefined) return []
  try {
    const found = await listedFiles(originOf(site), await checkSnapshot(site, await read()))
    return found.ok ? declaredNamespaces(found.manifest.integrations ?? [], site.ids) : []
  } catch {
    return []
  }
}

/**
 * The list of packets not added when it could not be made at all: every namespace the build embedded for `packets`, `*` left out, closed, as the namespaces of a packet nothing says was added. It reads no file and never throws,
 * so what a failure leaves is a closed namespace and never an open one. A private session lists each as `private`, as it does with a list it can make.
 */
export function closedByBuild (packets: readonly ListedSite[], privateSession: boolean): readonly PendingPacket[] {
  return packets.flatMap((packet) => {
    try {
      const origin = originOf(packet.site)
      return (packet.namespaces ?? []).filter((namespace) => namespace !== '*').map((namespace): PendingPacket => privateSession
        ? { namespace, origin, state: 'private', reason: 'a private window adds nothing' }
        : { namespace, origin, state: 'installing', reason: UNKNOWN_WORDS })
    } catch {
      // An address no site can have is refused where the packet is tried; it adds nothing.
      return []
    }
  })
}

/** Reads what `packets` declare, then answers, each time it is asked, from the profile's record and the registry's state: a private session reads none and writes none. */
export function resolverPacketsOf (packets: readonly ListedSite[], userData: string, privateSession: boolean, registry?: PacketsRegistry): ResolverPackets {
  const declared = Promise.all(packets.map(async (packet) => {
    try {
      return [{ origin: originOf(packet.site), namespaces: await namespacesOf(packet) }]
    } catch {
      // An address no site can have is refused where the packet is tried; it adds nothing.
      return []
    }
  }))
  const standing = async () => (await declared).flat().filter(({ namespaces }) => namespaces.length > 0)
  const recordNow = () => createPreinstallRecord({ userData, log: () => {} })
  // Whether the packet counts as added: the record says it was, and the registry can be read for it, so the absence of its row is the person's removal and not a file or a row this build could not use.
  const addedIn = (record: ReturnType<typeof recordNow>, origin: string): boolean => record.added(origin) && registry?.blocked(origin) !== true
  // A private session reads no record, so a namespace there is open only where the registry it runs holds the packet's own row of it and can be read for the packet: the registry then says how names are asked, as it does in the profile.
  const heldHere = (origin: string, namespace: string): boolean => registry !== undefined && !registry.blocked(origin) && registry.holds(origin, namespace)
  // A private session keeps the list in memory and never places: it reads no profile file, so the namespace stays closed there.
  const placed = createOwedList(privateSession ? undefined : join(userData, INTEGRATIONS_DIR, ENGINE_PLACED_FILE), PLACED_WORDS, () => {})
  return {
    closed: async () => {
      if (privateSession) return (await standing()).flatMap(({ origin, namespaces }) => namespaces.filter((namespace) => !heldHere(origin, namespace)))
      const record = recordNow()
      return (await standing()).filter(({ origin }) => !addedIn(record, origin)).flatMap(({ namespaces }) => namespaces)
    },
    pending: async () => {
      const packets = await standing()
      if (privateSession) return packets.flatMap(({ origin, namespaces }) => namespaces.filter((namespace) => !heldHere(origin, namespace)).map((namespace): PendingPacket => ({ namespace, origin, state: 'private', reason: 'a private window adds nothing' })))
      const record = recordNow()
      const first = new Set(placed.list())
      return packets.filter(({ origin }) => !addedIn(record, origin)).flatMap(({ origin, namespaces }) => {
        if (record.added(origin)) return namespaces.map((namespace): PendingPacket => ({ namespace, origin, state: 'unreadable', reason: UNREADABLE_WORDS, ...first.has(namespace) ? { engineFirst: true as const } : {} }))
        const outcome = record.outcomeOf(origin)
        const state: PendingState = !record.mayTry(origin) ? 'given-up' : outcome?.startsWith('refused-') === true ? 'refused' : 'installing'
        const cutShort = outcome !== undefined && /^started-\d/.test(outcome)
        const reason = state === 'installing' && !cutShort ? 'it is being added now' : reasonOf(outcome)
        return namespaces.map((namespace): PendingPacket => ({ namespace, origin, state, reason, ...first.has(namespace) ? { engineFirst: true as const } : {} }))
      })
    },
    givenUp: async () => {
      if (privateSession) return []
      const record = recordNow()
      return (await standing()).filter(({ origin }) => !record.added(origin) && !record.mayTry(origin)).map(({ origin, namespaces }) => ({ origin, namespaces, outcome: record.outcomeOf(origin) ?? 'unreadable', reason: reasonOf(record.outcomeOf(origin)) }))
    },
    canTryAgain: async (origin) => !privateSession && (await standing()).some((packet) => packet.origin === origin) && !recordNow().added(origin),
    place: async (namespace, first) => {
      if (privateSession || !(await standing()).some((packet) => packet.namespaces.includes(namespace))) return false
      return first ? placed.add(namespace) : placed.drop(namespace)
    },
    retriedAtStart: async (origin) => !privateSession && (await standing()).some((packet) => packet.origin === origin),
    reopen: async (only) => {
      if (privateSession) return []
      const record = recordNow()
      const spent = new Set(packets.flatMap((packet) => {
        try {
          const origin = originOf(packet.site)
          const outcome = record.outcomeOf(origin)
          if ((only !== undefined && origin !== only) || record.added(origin) || record.mayTry(origin) || outcome === undefined) return []
          // What the person may have removed is not tried by itself, unless the profile holds a row of it again.
          if (only === undefined && outcome === REMOVED && !(packet.namespaces ?? []).some((namespace) => registry?.holds(origin, namespace) === true)) return []
          return [origin]
        } catch {
          return []
        }
      }))
      if (spent.size === 0) return []
      return (await standing()).filter(({ origin }) => spent.has(origin) && record.reopen(origin)).map(({ origin }) => origin)
    }
  }
}

/** How each state that keeps a namespace closed is said in a report, and what the browser does next. */
const STANDING: Readonly<Record<Exclude<PendingState, 'private'>, { readonly words: string, readonly next: string }>> = {
  installing: { words: 'being added', next: 'A name opened meanwhile waits for it, within the deadline of its load, and is answered once it is added. A start the browser stopped is counted, and tried again at the next start.' },
  refused: { words: 'refused', next: 'A name resolver the browser carries is tried again, with every check, until its tries are spent, and each time it starts after that.' },
  'given-up': { words: 'given up', next: 'A name resolver the browser carries is tried again each time it starts, whatever an earlier report says of its tries, unless it is one that was not added again after the record of what was added was lost.' },
  unreadable: { words: 'not counted as added', next: 'It counts as added again once the list of integrations this profile added can be used; the files that cannot are named in Integrations.' }
}

/** Notes in a report, once for each packet, state and reason in `told`, that the names under a packet's namespaces cannot be opened until the packet is added, in the words the page of such a name and its row say. A private window notes nothing: it adds no packet. */
export function noteClosed (pending: readonly PendingPacket[], told: Set<string>): void {
  const byOrigin = new Map<string, PendingPacket[]>()
  for (const packet of pending) if (packet.state !== 'private') byOrigin.set(packet.origin, [...byOrigin.get(packet.origin) ?? [], packet])
  for (const [origin, packets] of byOrigin) {
    const { state, reason } = packets[0]!
    const line = `${origin} ${state} ${reason}`
    if (told.has(line) || state === 'private') continue
    told.add(line)
    const standing = STANDING[state]
    noteProblem({
      area: 'integration',
      code: 'preinstall-resolver-closed',
      summary: `Names under ${packets.map(({ namespace }) => namespace).join(', ')} cannot be opened yet: the name resolver this browser carries for them, from ${new URL(origin).host}, is not added (${reason}).`,
      detail: `${origin}: ${standing.words}. No name under these domains is looked up in DNS or anywhere else meanwhile, unless the person places the engine row above the resolver's row in Name resolution. ${standing.next}`
    })
  }
}
