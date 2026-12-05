// The namespaces of the name resolvers the packets this build lists will add, for the ones not added yet. A packet is not added yet while the record still allows a try of it
// (`PreinstallRecord.mayTry`): one never tried, one a quit or a crash cut short, one refused for a reason that comes and goes, or one refused fewer than `MAX_PREINSTALL_TRIES` times; an
// added packet, one the profile already held, and one given up are not. The router closes these namespaces until their rows are in the registry (`../verifier/pending-resolvers.ts`), so a name under
// one never reaches DNS while its resolver is still being added. What a packet declares is read once, from its checked files, and a packet whose files cannot be read declares nothing.
import type { ListedSite } from './listed.js'
import { createPreinstallRecord } from './record.js'
import { originOf } from '../integrations/install-entry-points.js'
import { checkSnapshot } from './snapshot.js'
import { listedFiles } from '../shipped-bundle/listed-files.js'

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

/**
 * Reads what `packets` declare, then answers, each time it is called, the namespaces of the packets the profile's record still allows a try of. A private session adds nothing,
 * so it has none.
 */
export function pendingNamespacesOf (packets: readonly ListedSite[], userData: string, privateSession: boolean): () => Promise<readonly string[]> {
  const declared = privateSession
    ? undefined
    : Promise.all(packets.map(async (packet) => {
      try {
        return [{ origin: originOf(packet.site), namespaces: await namespacesOf(packet) }]
      } catch {
        // An address no site can have is refused where the packet is tried; it adds nothing.
        return []
      }
    }))
  return async () => {
    if (declared === undefined) return []
    const record = createPreinstallRecord({ userData, log: () => {} })
    return (await declared).flat().filter(({ origin }) => record.mayTry(origin)).flatMap(({ namespaces }) => namespaces)
  }
}
