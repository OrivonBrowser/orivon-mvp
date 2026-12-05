// The namespaces of the name resolvers the packets this build lists add, and what the profile's record says of those packets. A namespace stays closed to the router until its
// resolver is added (`../verifier/pending-resolvers.ts`): a name under it opens nowhere and never reaches DNS. It is closed for every packet the record does not say was added
// (`PreinstallRecord.added`): one never tried, one a quit or a crash cut short, one refused, and one given up, whose tries are spent or whose starts were cut short five times in a row.
// Only an added packet opens its namespace, and the person's removal of it then hands the namespace to the engine row of `*`: the record keeps saying added, so a removal stays removed.
// A packet given up is tried again at the next start (`reopen`) and the report names it. A private session adds nothing and reads no record of the profile, so it cannot tell a packet
// the person removed from one not added: it keeps every namespace closed, and the namespaces the registry names open as it says. What a packet declares is read once, from its checked
// files, and a packet whose files cannot be read declares nothing.
import { noteProblem } from '../diagnostics/problem-hook.js'
import type { ListedSite } from './listed.js'
import { createPreinstallRecord } from './record.js'
import { checkSnapshot, originOf } from './snapshot.js'
import { listedFiles } from '../shipped-bundle/listed-files.js'

/** A packet the record gives up: not added, and no try left. `outcome` is how its last try ended (`unreadable` when the record cannot be read). */
export interface GivenUp {
  readonly origin: string
  readonly namespaces: readonly string[]
  readonly outcome: string
}

export interface ResolverPackets {
  /** The namespaces kept closed now: those of every listed packet the record does not say was added, and in a private session those of every listed packet. */
  readonly closed: () => Promise<readonly string[]>
  /** The packets that declare a namespace and that the record gives up; none in a private session, which reads no record. */
  readonly givenUp: () => Promise<readonly GivenUp[]>
  /** Whether a packet given up is tried again at each start: true for a packet that declares a namespace, in a session that adds packets. */
  readonly retriedAtStart: (origin: string) => Promise<boolean>
  /** Gives each packet that declares a namespace and that the record gives up a fresh run of tries; the origins it did so for. It reads no file when no packet is given up, and writes nothing in a private session. */
  readonly reopen: () => Promise<readonly string[]>
}

/** The namespaces `site` declares for the integrations its listing names, `*` left out: it is the group of every other name, which the engine row always holds. */
async function namespacesOf ({ site, read }: ListedSite): Promise<readonly string[]> {
  if (read === undefined) return []
  try {
    const found = await listedFiles(originOf(site), await checkSnapshot(site, await read()))
    if (!found.ok) return []
    return (found.manifest.integrations ?? []).flatMap((declaration) => declaration.type === 'name-resolution' && site.ids.includes(declaration.id) ? declaration.namespaces.filter((namespace) => namespace !== '*') : [])
  } catch {
    return []
  }
}

/** Reads what `packets` declare, then answers, each time it is asked, from the profile's record: a private session reads none and writes none. */
export function resolverPacketsOf (packets: readonly ListedSite[], userData: string, privateSession: boolean): ResolverPackets {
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
  return {
    closed: async () => {
      if (privateSession) return (await standing()).flatMap(({ namespaces }) => namespaces)
      const record = recordNow()
      return (await standing()).filter(({ origin }) => !record.added(origin)).flatMap(({ namespaces }) => namespaces)
    },
    givenUp: async () => {
      if (privateSession) return []
      const record = recordNow()
      return (await standing()).filter(({ origin }) => !record.added(origin) && !record.mayTry(origin)).map(({ origin, namespaces }) => ({ origin, namespaces, outcome: record.outcomeOf(origin) ?? 'unreadable' }))
    },
    retriedAtStart: async (origin) => !privateSession && (await standing()).some((packet) => packet.origin === origin),
    reopen: async () => {
      if (privateSession) return []
      const record = recordNow()
      const spent = new Set(packets.flatMap((packet) => {
        try {
          const origin = originOf(packet.site)
          return !record.added(origin) && !record.mayTry(origin) && record.outcomeOf(origin) !== undefined ? [origin] : []
        } catch {
          return []
        }
      }))
      if (spent.size === 0) return []
      return (await standing()).filter(({ origin }) => spent.has(origin) && record.reopen(origin)).map(({ origin }) => origin)
    }
  }
}

/** Notes in a report, once for each packet and outcome in `told`, that the names under a packet's namespaces cannot be opened until the packet is added. */
export function noteGivenUp (given: readonly GivenUp[], told: Set<string>): void {
  for (const { origin, namespaces, outcome } of given) {
    const line = `${origin} ${outcome}`
    if (told.has(line)) continue
    told.add(line)
    noteProblem({
      area: 'integration',
      code: 'preinstall-resolver-closed',
      summary: `Names under ${namespaces.join(', ')} cannot be opened yet: the name resolver this browser carries for them, from ${new URL(origin).host}, was not added.`,
      detail: `${origin}: ${outcome}. No name under these domains is looked up in DNS or anywhere else meanwhile. A name resolver the browser carries is tried again each time it starts, whatever an earlier report says of its tries.`
    })
  }
}
