// IPFS_0_1, IPFS_0_2 and IPFS_0_3 answered by the IPFS node Orivon ships, in the space of the caller that asked. Keeping files (add, pin,
// unpin, pins) and importing a folder is answered `unavailable` wherever the node does not keep them: the host says so, this
// provider passes it on. A pin's size is 0 when the node does not report one. Showing a kept folder in a preview tab is the
// browser's alone and not asked of this provider (`./ipfs-preview.ts`).

import { fail } from '../../../broker/errors.js'
import { carRoot } from '../../../protocols/ipfs/car-root.js'
import { canonicalCid } from '../../../protocols/ipfs/names.js'
import type { CodeProvider } from '../standard-router.js'
import { ImportBook, IMPORT_CHUNK_BYTES } from './ipfs-imports.js'
import { MAX_READ_BYTES, codeFailureCode, failedWith, msLeft, routeOriginOf, servedForHost, type BuiltinEnvironment, type BuiltinVerifier } from './environment.js'

export const IPFS_PROVIDER_ID = 'builtin-ipfs'

export function createIpfsProvider (verifier: BuiltinVerifier, env: BuiltinEnvironment, imports = new ImportBook({ log: (line) => { console.log(line) } })): CodeProvider {
  async function read (args: readonly unknown[], caller: string, ms: number, origin: string | undefined, signal: AbortSignal, sender: number | undefined): Promise<Uint8Array> {
    const reply = await verifier.verifierIpfsGet(caller, args[0] as string, args[1] as string | undefined, MAX_READ_BYTES, ms, origin, signal, sender)
    return reply.ok ? reply.bytes : failedWith(codeFailureCode(reply.failure))
  }

  /** The content an IPNS name points at now: the bytes of one file of it, or its content id and the sequence of the record that names it. The host proves the record again for each call. */
  async function readName (fn: string, args: readonly unknown[], caller: string, ms: number, origin: string | undefined, signal: AbortSignal, sender: number | undefined): Promise<unknown> {
    if (fn === 'nameGet') {
      const reply = await verifier.verifierIpnsGet(caller, args[0] as string, args[1] as string | undefined, MAX_READ_BYTES, ms, origin, signal, sender)
      return reply.ok ? reply.bytes : failedWith(codeFailureCode(reply.failure))
    }
    const reply = await verifier.verifierIpnsResolve(caller, args[0] as string, ms, origin, signal, sender)
    return reply.ok ? { cid: reply.cid, ...(reply.sequence !== undefined && { sequence: reply.sequence }) } : failedWith(codeFailureCode(reply.failure))
  }

  /** The three steps of a folder's import, kept by the caller's own id; the CAR goes to the node only when every declared byte is here and its header names one root. */
  async function importFolder (fn: string, args: readonly unknown[], caller: string, ms: number, origin: string | undefined, signal: AbortSignal, sender: number | undefined): Promise<unknown> {
    const id = args[0] as string
    if (fn === 'importBegin') {
      imports.begin(caller, id, args[1] as number)
      return { chunkBytes: IMPORT_CHUNK_BYTES }
    }
    if (fn === 'importChunk') return { received: imports.chunk(caller, id, args[1] as Uint8Array) }
    const car = imports.end(caller, id)
    const named = carRoot(car)
    if (!named.ok) {
      imports.close(caller, id, { refused: 'the CAR does not decode' })
      throw fail('invalid', 'the request was refused')
    }
    try {
      const reply = await verifier.verifierIpfsImport(caller, car, ms, origin, signal, sender)
      if (!reply.ok) {
        imports.close(caller, id, { refused: `the node side answered ${reply.failure}` })
        return failedWith(codeFailureCode(reply.failure))
      }
      imports.close(caller, id, { kept: { bytes: reply.imported.bytes, blocks: reply.imported.blocks } })
      return { cid: reply.imported.cid, bytes: reply.imported.bytes }
    } catch (error) {
      imports.close(caller, id, { refused: 'the host did not answer' })
      throw error
    }
  }

  return {
    id: IPFS_PROVIDER_ID,
    name: "Orivon's IPFS node",
    where: 'this computer',
    codes: ['IPFS_0_1', 'IPFS_0_2', 'IPFS_0_3'],
    async call (code, fn, args, context) {
      const parties = servedForHost(env, context)
      const { caller, sender } = parties
      const ms = msLeft(env, context)
      const origin = routeOriginOf(parties)
      switch (fn) {
        case 'get': return await read(args, caller, ms, origin, context.signal, sender)
        // A path is a file or a folder by its own node: the host reads no file and walks no folder. What a mount cannot say (a folder it cannot read, a file it can only measure past the read limit) this provider cannot answer, and the next provider in the person's order may.
        case 'stat': {
          if (typeof args[0] !== 'string' || canonicalCid(args[0]) === undefined) throw fail('invalid', 'the request was refused')
          const reply = await verifier.verifierIpfsStat(caller, args[0], args[1] as string | undefined, ms, origin, context.signal, sender)
          if (reply.ok) return { size: reply.size, kind: reply.kind }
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
        case 'nameGet': case 'resolve': {
          if (code !== 'IPFS_0_3') throw fail('unavailable', 'no provider can answer this call now')
          return await readName(fn, args, caller, ms, origin, context.signal, sender)
        }
        case 'importBegin': case 'importChunk': case 'importEnd': {
          if (code !== 'IPFS_0_2' && code !== 'IPFS_0_3') throw fail('unavailable', 'no provider can answer this call now')
          return await importFolder(fn, args, caller, ms, origin, context.signal, sender)
        }
        default: throw fail('unavailable', 'no provider can answer this call now')
      }
    }
  }
}
