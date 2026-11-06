// IPFS_0_1 and IPFS_0_2 answered by the IPFS node Orivon ships, in the space of the caller that asked. Keeping files (add, pin,
// unpin, pins) and importing a folder is answered `unavailable` wherever the node does not keep them: the host says so, this
// provider passes it on. A pin's size is 0 when the node does not report one. Showing a kept folder in a preview tab is the
// browser's own (`../../preview/`), reached through the environment.

import { fail } from '../../../broker/errors.js'
import { carRoot } from '../../../protocols/ipfs/car-root.js'
import { canonicalCid } from '../../../protocols/ipfs/names.js'
import type { PreviewOpener } from '../../preview/preview-ports.js'
import type { CodeProvider } from '../standard-router.js'
import { ImportBook, IMPORT_CHUNK_BYTES } from './ipfs-imports.js'
import { MAX_READ_BYTES, codeFailureCode, failedWith, msLeft, routeOriginOf, servedForHost, type BuiltinEnvironment, type BuiltinVerifier } from './environment.js'

export const IPFS_PROVIDER_ID = 'builtin-ipfs'

const MAX_HOST_LABEL = 63

export function createIpfsProvider (verifier: BuiltinVerifier, env: BuiltinEnvironment, imports = new ImportBook({ log: (line) => { console.log(line) } })): CodeProvider {
  async function read (args: readonly unknown[], caller: string, ms: number, origin: string | undefined, signal: AbortSignal, sender: number | undefined): Promise<Uint8Array> {
    const reply = await verifier.verifierIpfsGet(caller, args[0] as string, args[1] as string | undefined, MAX_READ_BYTES, ms, origin, signal, sender)
    return reply.ok ? reply.bytes : failedWith(codeFailureCode(reply.failure))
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

  /** A folder the caller keeps, shown in a tab of its own that is not published. A folder the caller does not keep is `invalid`, as one it never imported is. */
  async function openPreview (previews: PreviewOpener, cid: string, caller: string, origin: string | undefined, sender: number | undefined, ms: number, signal: AbortSignal): Promise<true> {
    const outcome = await previews({ cid, caller, origin, sender, ms, signal })
    if (outcome.ok) return true
    switch (outcome.why) {
      case 'not-kept': return failedWith('invalid')
      case 'limit': return failedWith('limit')
      case 'no-window': return failedWith('unavailable')
      default: return failedWith(codeFailureCode(outcome.failure))
    }
  }

  return {
    id: IPFS_PROVIDER_ID,
    name: "Orivon's IPFS node",
    where: 'this computer',
    codes: ['IPFS_0_1', 'IPFS_0_2'],
    async call (code, fn, args, context) {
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
        case 'importBegin': case 'importChunk': case 'importEnd': {
          if (code !== 'IPFS_0_2') throw fail('unavailable', 'no provider can answer this call now')
          return await importFolder(fn, args, caller, ms, origin, context.signal, sender)
        }
        case 'previewOpen': {
          if (code !== 'IPFS_0_2') throw fail('unavailable', 'no provider can answer this call now')
          const cid = typeof args[0] === 'string' ? canonicalCid(args[0]) : undefined
          // The content id is the preview's host name, and a host name's label is 63 characters at most. Text that is no content id is invalid whether or not a tab could be opened.
          if (cid === undefined || cid.length > MAX_HOST_LABEL) throw fail('invalid', 'the request was refused')
          const previews = env.previews
          if (previews === undefined) throw fail('unavailable', 'no provider can answer this call now')
          return await openPreview(previews, cid, caller, origin, sender, ms, context.signal)
        }
        default: throw fail('unavailable', 'no provider can answer this call now')
      }
    }
  }
}
