// IPFS_0_1, IPFS_0_2 and IPFS_0_3 answered by the IPFS node Orivon ships, in the space of the caller that asked. Keeping files (add, pin,
// unpin, pins) and importing a folder is answered `unavailable` wherever the node does not keep them: the host says so, this
// provider passes it on. The reads of the node itself (`block`, `providers`, `nameRecord`) are answered from what the host checked and counted by how each ended. A pin's size is 0 when the node does not report one. Showing a kept folder in a preview tab is the
// browser's alone and not asked of this provider (`./ipfs-preview.ts`).

import { fail } from '../../../broker/errors.js'
import { carRoot } from '../../../protocols/ipfs/car-root.js'
import { canonicalCid } from '../../../protocols/ipfs/names.js'
import type { CodeProvider } from '../standard-router.js'
import { ImportBook, IMPORT_CHUNK_BYTES } from './ipfs-imports.js'
import { READ_ENDING_OF_FAILURE } from './ipfs-read-counts.js'
import type { IpfsReadEnding, IpfsReadFunction } from './ipfs-read-counts.js'
import { MAX_READ_BYTES, codeFailureCode, failedWith, msLeft, routeOriginOf, servedForHost, type BuiltinEnvironment, type BuiltinVerifier } from './environment.js'

export const IPFS_PROVIDER_ID = 'builtin-ipfs'

/** What a lookup of providers is asked for when the page names neither: the time and the number of peers the standard's description says. */
const DEFAULT_PROVIDERS_MS = 8_000
const DEFAULT_PROVIDERS = 20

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

  /** Notes how a read of the node ended, for the report. */
  const noted = (fn: IpfsReadFunction, ending: IpfsReadEnding): void => { env.noteIpfsRead?.(fn, ending) }
  /** `ask`'s reply, or the error it ended in, which is counted as the read the host did not answer. */
  const asked = async <T>(fn: IpfsReadFunction, ask: Promise<T>): Promise<T> => await ask.catch((error: unknown) => { noted(fn, 'unavailable'); throw error })

  /** One raw block, checked against its content id by the host: from the node's own store of the caller, or from the network alone. */
  async function readBlock (args: readonly unknown[], caller: string, ms: number, origin: string | undefined, signal: AbortSignal, sender: number | undefined): Promise<Uint8Array> {
    const options = args[1] as { readonly network?: boolean } | undefined
    const reply = await asked('block', verifier.verifierIpfsBlock(caller, args[0] as string, options?.network === true, ms, origin, signal, sender))
    noted('block', reply.ok ? 'answered' : READ_ENDING_OF_FAILURE[reply.failure])
    return reply.ok ? reply.bytes : failedWith(codeFailureCode(reply.failure))
  }

  /** Who the network says provides a content id: how many were found, whether the lookup ended by itself, and the peers it listed. */
  async function readProviders (args: readonly unknown[], caller: string, ms: number, origin: string | undefined, signal: AbortSignal, sender: number | undefined): Promise<unknown> {
    const options = args[1] as { readonly timeoutMs?: number, readonly max?: number } | undefined
    const reply = await asked('providers', verifier.verifierIpfsProviders(caller, args[0] as string, options?.timeoutMs ?? DEFAULT_PROVIDERS_MS, options?.max ?? DEFAULT_PROVIDERS, ms, origin, signal, sender))
    noted('providers', reply.ok ? 'answered' : READ_ENDING_OF_FAILURE[reply.failure])
    return reply.ok ? { count: reply.providers.count, complete: reply.providers.complete, peers: [...reply.providers.peers] } : failedWith(codeFailureCode(reply.failure))
  }

  /** The signed record of a name as its key signed it, and what it says: the host proved it as it proves `resolve`, and followed nothing it points at. */
  async function readRecord (args: readonly unknown[], caller: string, ms: number, origin: string | undefined, signal: AbortSignal, sender: number | undefined): Promise<unknown> {
    const reply = await asked('nameRecord', verifier.verifierIpnsRecord(caller, args[0] as string, ms, origin, signal, sender))
    if (!reply.ok) {
      noted('nameRecord', READ_ENDING_OF_FAILURE[reply.failure])
      return failedWith(codeFailureCode(reply.failure))
    }
    const { answer } = reply
    noted('nameRecord', answer.state === 'found' ? 'answered' : answer.state)
    if (answer.state === 'none') return { state: 'none' }
    if (answer.state === 'ended') return { state: 'ended', ...(answer.sequence !== undefined && { sequence: answer.sequence }), validUntil: answer.validUntil }
    return { state: 'found', record: answer.record, value: answer.value, ...(answer.sequence !== undefined && { sequence: answer.sequence }), validUntil: answer.validUntil }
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
        case 'block': case 'providers': case 'nameRecord': {
          if (code !== 'IPFS_0_3') throw fail('unavailable', 'no provider can answer this call now')
          if (fn === 'block') return await readBlock(args, caller, ms, origin, context.signal, sender)
          return await (fn === 'providers' ? readProviders : readRecord)(args, caller, ms, origin, context.signal, sender)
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
