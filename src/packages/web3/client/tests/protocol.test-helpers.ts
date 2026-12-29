// The three operations of `PROTOCOL_0_1` over a Web3Client, as a protocol row answers them: a name in, an answer of fixed fields out,
// a mount id minted for each mount. This is the adapter a row's page puts around the client, so a scheme file's vectors can be run
// against the client itself.

import type { ConformanceInvoke } from '../../../../standards/conformance.js'
import type { Web3Client } from '../client.js'
import type { Web3Mount } from '../mount.js'
import { problemOf, wordsFor } from '../words.js'
import { Web3Error } from '../errors.js'

export function protocolInvoke (client: Web3Client): ConformanceInvoke {
  const mounts = new Map<string, Web3Mount>()
  return async (fn, args) => {
    switch (fn) {
      case 'canonical':
        return client.canonical(String(args[1]))
      case 'mount': {
        const mounted = await client.mount(String(args[1]))
        if (mounted.mount === null) return { mountId: null, identity: null, problem: mounted.problem, detail: mounted.detail }
        const mountId = `m${mounts.size + 1}`
        mounts.set(mountId, mounted.mount)
        return { mountId, identity: mounted.identity, problem: null, detail: null }
      }
      case 'read': {
        const mount = mounts.get(String(args[0]))
        if (mount === undefined) throw Object.assign(new Error('a mount that was never made'), { code: 'invalid' })
        try {
          return await client.read(mount, String(args[1]), String(args[2]), Number(args[3]), Number(args[4]))
        } catch (error) {
          if (!(error instanceof Web3Error)) throw error
          throw Object.assign(new Error(wordsFor(error)), { code: problemOf(error) === 'unavailable' ? 'unavailable' : 'invalid' })
        }
      }
      default:
        throw Object.assign(new Error(`no function ${fn}`), { code: 'invalid' })
    }
  }
}
