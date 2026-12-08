// IPFS_0_2's and IPFS_0_3's publish and address groups answered by the browser itself, for the site that asked: a folder it keeps, announced from this computer
// after the check before publishing and the person's yes, and an IPNS name that points at it. It is registered as a core provider, so the router
// asks it and no installed integration, whichever integrations declare IPFS_0_2 or IPFS_0_3: the order of those checks is the browser's own business
// (`../../announce/`), and a provider that skipped them would announce what the person never saw.

import { fail } from '../../../broker/errors.js'
import type { Announcer, Named } from '../../announce/announcer.js'
import type { CodeProvider } from '../standard-router.js'
import { msLeft, routeOriginOf, servedForHost, type BuiltinEnvironment } from './environment.js'

export const IPFS_ANNOUNCE_PROVIDER_ID = 'builtin-ipfs-announce'

/** IPFS_0_2's namePublish result has no `put` and stays as it was: only IPFS_0_3 says how far the put got. */
function withoutPut (named: Named): Named {
  if (named.verdict !== 'ok') return named
  return { verdict: named.verdict, name: named.name, sequence: named.sequence, peers: named.peers }
}

export function createIpfsAnnounceProvider (announcer: Announcer, env: BuiltinEnvironment): CodeProvider {
  return {
    id: IPFS_ANNOUNCE_PROVIDER_ID,
    name: "Orivon's IPFS publishing",
    where: 'this computer',
    codes: ['IPFS_0_2', 'IPFS_0_3'],
    groups: { IPFS_0_2: ['publish', 'address'], IPFS_0_3: ['publish', 'address'] },
    async call (code, fn, args, context) {
      if (code !== 'IPFS_0_2' && code !== 'IPFS_0_3') throw fail('unavailable', 'no provider can answer this call now')
      const parties = servedForHost(env, context)
      const call = { caller: parties.caller, origin: routeOriginOf(parties), sender: parties.sender, ms: msLeft(env, context), signal: context.signal }
      switch (fn) {
        case 'provide': return await announcer.provide(call, args[0] as string)
        case 'unprovide': return await announcer.unprovide(call, args[0] as string)
        case 'published': return await announcer.published(call)
        case 'keyCreate': return await announcer.keyCreate(call, args[0] as string)
        // Only IPFS_0_3 takes the options of a name's record and tells its put: IPFS_0_2's module has two arguments and stays as it was.
        case 'namePublish': {
          const named = await announcer.namePublish(call, args[0] as string, args[1] as string, code === 'IPFS_0_3' ? (args[2] as { readonly lifetime?: number } | undefined)?.lifetime : undefined)
          return code === 'IPFS_0_3' ? named : withoutPut(named)
        }
        case 'namePut': return await announcer.namePut(call, args[0] as string, args[1] as Uint8Array, (args[2] as { readonly every?: number } | undefined)?.every)
        case 'nameKept': return await announcer.nameKept(call)
        case 'nameUnkeep': return await announcer.nameUnkeep(call, args[0] as string)
        case 'keys': return await announcer.keys(call)
        case 'peerAddresses': return await announcer.peerAddresses(call)
        default: throw fail('unavailable', 'no provider can answer this call now')
      }
    }
  }
}
