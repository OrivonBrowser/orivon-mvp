// The decoders compiled into the browser, by id. A module names one as
// `{ kind: 'builtin', id }`. The process-wide set below registers the pure
// decoder file of each coin in src/wallet/, and src/standards never imports
// either. A WebAssembly decoder is never run here: it answers 'unavailable',
// and decoder-runner.ts sends it to the decoder host.

import type { DecoderSpec } from '../../standards/module-format.js'
import type { BuiltinDecoder } from '../../standards/decoders/types.js'
import { decodeIpfsStore } from '../../standards/decoders/ipfs-store.js'
import { decodeSwarmPublish } from '../../standards/decoders/swarm-publish.js'
import { decodeBtc } from '../../wallet/btc/btc-decoder.js'
import { decodeEth } from '../../wallet/eth/eth-decoder.js'
import { decodeNostr } from '../../wallet/nostr/nostr-decoder.js'

/** Why no facts came out: no decoder can run, or it refused the payload. */
export type DecodeOutcome =
  | { readonly ok: true, readonly facts: string }
  | { readonly ok: false, readonly reason: 'unavailable' | 'invalid' }

export interface BuiltinDecoders {
  /** Registers `decoder` under `id`; throws on a malformed or taken id. */
  register (id: string, decoder: BuiltinDecoder): void
  has (id: string): boolean
  ids (): readonly string[]
  /** The facts `payload` states under decoder `id`. */
  decode (id: string, payload: Uint8Array): DecodeOutcome
}

const ID = /^[a-z][a-z0-9-]{0,63}$/
const UNSAFE_FACTS = /[\p{Cc}\p{Cf}\u2028\u2029]/u
const MAX_PAYLOAD_BYTES = 262_144
const MAX_FACTS_LENGTH = 500

/** A set of decoders holding the ones that ship with the browser. */
export function createBuiltinDecoders (): BuiltinDecoders {
  const decoders = new Map<string, BuiltinDecoder>()
  const set: BuiltinDecoders = {
    register (id, decoder) {
      if (!ID.test(id)) throw new Error(`decoder id ${JSON.stringify(id)} is not a lower case identifier`)
      if (decoders.has(id)) throw new Error(`decoder ${id} is already registered`)
      decoders.set(id, decoder)
    },
    has: (id) => decoders.has(id),
    ids: () => [...decoders.keys()],
    decode (id, payload) {
      const decoder = decoders.get(id)
      if (decoder === undefined) return { ok: false, reason: 'unavailable' }
      if (!(payload instanceof Uint8Array) || payload.byteLength > MAX_PAYLOAD_BYTES) return { ok: false, reason: 'invalid' }
      let facts: string | null
      try {
        facts = decoder(payload)
      } catch {
        return { ok: false, reason: 'invalid' }
      }
      if (typeof facts !== 'string' || facts.length === 0 || facts.length > MAX_FACTS_LENGTH || UNSAFE_FACTS.test(facts)) {
        return { ok: false, reason: 'invalid' }
      }
      return { ok: true, facts }
    }
  }
  set.register('ipfs-store', decodeIpfsStore)
  return set
}

/** The process-wide set the confirmation reads. */
export const builtinDecoders: BuiltinDecoders = createBuiltinDecoders()
builtinDecoders.register('nostr-0-1', decodeNostr)
builtinDecoders.register('eth-0-1', decodeEth)
builtinDecoders.register('btc-0-1', decodeBtc)
builtinDecoders.register('swarm-publish', decodeSwarmPublish)

export function registerBuiltinDecoder (id: string, decoder: BuiltinDecoder): void {
  builtinDecoders.register(id, decoder)
}

export function decodeBuiltin (id: string, payload: Uint8Array): DecodeOutcome {
  return builtinDecoders.decode(id, payload)
}

/** The facts of `payload` under a module's decoder. A WebAssembly decoder never runs in the main process, so it answers 'unavailable'; `createDecoderRunner` runs it in the decoder host. */
export function decodeFacts (decoder: DecoderSpec, payload: Uint8Array, decoders: BuiltinDecoders = builtinDecoders): DecodeOutcome {
  return decoder.kind === 'builtin' ? decoders.decode(decoder.id, payload) : { ok: false, reason: 'unavailable' }
}
