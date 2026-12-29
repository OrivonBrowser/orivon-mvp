// Runs a module's decoder: a built-in one here, in the main process, and a WebAssembly one in the decoder host,
// which bounds it by time and memory (decoder-host/). The caller hands over the decoder's file, already read from
// the module's bundle; the runner checks it against the hash the module pins.

import { createHash } from 'node:crypto'
import type { DecoderSpec } from '../../standards/module-format.js'
import { checkWasmLimits } from '../../standards/wasm-limits.js'
import { MAX_DECODE_PAYLOAD_BYTES } from './decoder-host/protocol.js'
import type { DecodeRequest } from './decoder-host/protocol.js'
import type { HostOutcome } from './decoder-host/decoder-host-supervisor.js'
import { decodeFacts } from './builtin-decoders.js'
import type { BuiltinDecoders, DecodeOutcome } from './builtin-decoders.js'

type WasmDecoder = Extract<DecoderSpec, { readonly kind: 'wasm' }>

/** The slice of the decoder host's supervisor the runner uses. */
export interface DecoderHostClient {
  request: (job: Omit<DecodeRequest, 'type' | 'id'>) => Promise<HostOutcome>
}

/** How a module's vectors fared: the first that failed, and how. */
export type VectorCheck =
  | { readonly ok: true }
  | { readonly ok: false, readonly index: number, readonly reason: 'mismatch' | 'invalid' | 'unavailable' }

export interface DecoderRunner {
  /** The facts of `payload` under `decoder`; `wasm` is the decoder's file when it is a WebAssembly one. Lines of facts are joined with a line feed. */
  decode: (decoder: DecoderSpec, payload: Uint8Array, wasm?: Uint8Array) => Promise<DecodeOutcome>
  /** Runs every vector of a WebAssembly decoder and compares the facts. */
  checkVectors: (decoder: WasmDecoder, wasm: Uint8Array) => Promise<VectorCheck>
}

export interface DecoderRunnerDeps {
  readonly host: DecoderHostClient
  readonly builtin?: BuiltinDecoders
}

function fromHex (hex: string): Uint8Array {
  return Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16))
}

export function createDecoderRunner (deps: DecoderRunnerDeps): DecoderRunner {
  const decodeWasm = async (decoder: WasmDecoder, payload: Uint8Array, wasm: Uint8Array | undefined): Promise<DecodeOutcome> => {
    if (wasm === undefined || createHash('sha256').update(wasm).digest('hex') !== decoder.sha256) return { ok: false, reason: 'invalid' }
    if (payload.byteLength > MAX_DECODE_PAYLOAD_BYTES || !checkWasmLimits(wasm).ok) return { ok: false, reason: 'invalid' }
    const outcome = await deps.host.request({ module: wasm, export: decoder.export, payload })
    if (outcome.ok) return { ok: true, facts: outcome.lines.join('\n') }
    return { ok: false, reason: outcome.reason === 'invalid' || outcome.reason === 'timeout' ? 'invalid' : 'unavailable' }
  }
  return {
    async decode (decoder, payload, wasm) {
      if (decoder.kind === 'builtin') return deps.builtin === undefined ? decodeFacts(decoder, payload) : decodeFacts(decoder, payload, deps.builtin)
      return await decodeWasm(decoder, payload, wasm)
    },
    async checkVectors (decoder, wasm) {
      for (const [index, vector] of decoder.vectors.entries()) {
        const outcome = await decodeWasm(decoder, fromHex(vector.payload), wasm)
        if (!outcome.ok) return { ok: false, index, reason: outcome.reason }
        if (outcome.facts !== vector.facts) return { ok: false, index, reason: 'mismatch' }
      }
      return { ok: true }
    }
  }
}
