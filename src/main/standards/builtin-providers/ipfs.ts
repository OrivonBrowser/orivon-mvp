// IPFS_0_1 answered by the IPFS node Orivon ships, in the space of the caller that asked. Keeping files (add, pin,
// unpin, pins) is answered `unavailable` wherever the node does not keep them: the host says so, this provider passes it on.
// A pin's size is 0 when the node does not report one.

import { fail } from '../../../broker/errors.js'
import { canonicalCid } from '../../../protocols/ipfs/names.js'
import type { CodeProvider } from '../standard-router.js'
import { MAX_READ_BYTES, codeFailureCode, failedWith, msLeft, routeOriginOf, servedForHost, type BuiltinEnvironment, type BuiltinVerifier } from './environment.js'

export const IPFS_PROVIDER_ID = 'builtin-ipfs'

export function createIpfsProvider (verifier: BuiltinVerifier, env: BuiltinEnvironment): CodeProvider {
  async function read (args: readonly unknown[], caller: string, ms: number, origin: string | undefined, signal: AbortSignal, sender: number | undefined): Promise<Uint8Array> {
    const reply = await verifier.verifierIpfsGet(caller, args[0] as string, args[1] as string | undefined, MAX_READ_BYTES, ms, origin, signal, sender)
    return reply.ok ? reply.bytes : failedWith(codeFailureCode(reply.failure))
  }

  return {
    id: IPFS_PROVIDER_ID,
    name: "Orivon's IPFS node",
    where: 'this computer',
    codes: ['IPFS_0_1'],
    async call (_code, fn, args, context) {
      const parties = servedForHost(env, context)
      const { caller, sender } = parties
      const ms = msLeft(env, context)
      const origin = routeOriginOf(parties)
      switch (fn) {
        case 'get': return await read(args, caller, ms, origin, context.signal, sender)
        // The host has no stat of its own: a file is measured by reading it. A folder, or a file past the read limit, this provider cannot measure, and the next provider in the person's order may.
        case 'stat': {
          if (typeof args[0] !== 'string' || canonicalCid(args[0]) === undefined) throw fail('invalid', 'the request was refused')
          const reply = await verifier.verifierIpfsGet(caller, args[0], args[1] as string | undefined, MAX_READ_BYTES, ms, origin, context.signal, sender)
          if (reply.ok) return { size: reply.bytes.byteLength, kind: 'file' }
          return failedWith(reply.failure === 'refused' || reply.failure === 'limit' ? 'unavailable' : codeFailureCode(reply.failure))
        }
        case 'add': {
          const reply = await verifier.verifierIpfsAdd(caller, args[0] as Uint8Array, ms, origin, context.signal, sender)
          return reply.ok ? { cid: reply.cid } : failedWith(codeFailureCode(reply.failure))
        }
        case 'pin': {
          const reply = await verifier.verifierIpfsPin(caller, args[0] as string, false, ms, origin, context.signal, sender)
          return reply.ok ? { cid: reply.pin.cid, bytes: reply.pin.bytes ?? 0 } : failedWith(codeFailureCode(reply.failure))
        }
        case 'unpin': {
          const reply = await verifier.verifierIpfsPin(caller, args[0] as string, true, ms, origin, context.signal, sender)
          if (!reply.ok && reply.failure === 'not-found') return false
          return reply.ok ? true : failedWith(codeFailureCode(reply.failure))
        }
        case 'pins': {
          const reply = await verifier.verifierIpfsPins(caller, ms, origin, context.signal, sender)
          return reply.ok ? reply.pins.map((pin) => pin.cid) : failedWith(codeFailureCode(reply.failure))
        }
        default: throw fail('unavailable', 'no provider can answer this call now')
      }
    }
  }
}
