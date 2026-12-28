import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type { DecoderSpec } from '../../../standards/module-format.js'
import { createDecoderRunner } from '../decoder-runner.js'
import type { DecoderHostClient } from '../decoder-runner.js'
import { runDecode } from '../decoder-host/run-decode.js'
import { goodDecoder, importingDecoder, loopingDecoder } from '../decoder-host/tests/wasm-fixtures.js'

const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
const hex = (bytes: number[]): string => bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('')

type Wasm = Extract<DecoderSpec, { readonly kind: 'wasm' }>
const wasmSpec = (bytes: Uint8Array, vectors: Wasm['vectors'] = []): Wasm => ({ kind: 'wasm', file: 'd.wasm', sha256: sha(bytes), export: 'decode', vectors })

/** A host that runs the decode as the real one does, without a process. */
const host: DecoderHostClient = {
  request: async (job) => {
    const answer = await runDecode(job)
    return answer
  }
}

const payload = Uint8Array.from([7])

describe('createDecoderRunner', () => {
  it('runs a built-in decoder in this process and never asks the host', async () => {
    const runner = createDecoderRunner({ host: { request: async () => { throw new Error('asked') } } })
    expect(await runner.decode({ kind: 'builtin', id: 'ipfs-store' }, Uint8Array.from([1, 0, 0, 0x04, 0xd2]))).toEqual({ ok: true, facts: 'Keep 1.2 kB on this computer (IPFS)' })
  })

  it('runs a WebAssembly decoder through the host', async () => {
    const bytes = goodDecoder()
    expect(await createDecoderRunner({ host }).decode(wasmSpec(bytes), payload, bytes)).toEqual({ ok: true, facts: 'Keep 1.2 kB' })
  })

  it('joins the lines of a decoder with a line feed, and a two-line vector matches', async () => {
    const bytes = goodDecoder('Send 5 USDC\nFee 0.40')
    const runner = createDecoderRunner({ host })
    expect(await runner.decode(wasmSpec(bytes), payload, bytes)).toEqual({ ok: true, facts: 'Send 5 USDC\nFee 0.40' })
    expect(await runner.checkVectors(wasmSpec(bytes, [{ payload: hex([1]), facts: 'Send 5 USDC\nFee 0.40' }]), bytes)).toEqual({ ok: true })
  })

  it('refuses a file that does not match the pinned hash, and a missing file', async () => {
    const runner = createDecoderRunner({ host })
    expect(await runner.decode(wasmSpec(goodDecoder()), payload, goodDecoder('other'))).toEqual({ ok: false, reason: 'invalid' })
    expect(await runner.decode(wasmSpec(goodDecoder()), payload)).toEqual({ ok: false, reason: 'invalid' })
  })

  it('refuses a module that breaks the limits before the host sees it', async () => {
    const bytes = importingDecoder()
    const runner = createDecoderRunner({ host: { request: async () => { throw new Error('asked') } } })
    expect(await runner.decode(wasmSpec(bytes), payload, bytes)).toEqual({ ok: false, reason: 'invalid' })
  })

  it('answers invalid for a decoder that ran too long, and unavailable when the host cannot answer', async () => {
    const looping = loopingDecoder()
    expect(await createDecoderRunner({ host }).decode(wasmSpec(looping), payload, looping)).toEqual({ ok: false, reason: 'invalid' })
    const good = goodDecoder()
    const down = createDecoderRunner({ host: { request: async () => ({ ok: false, reason: 'unavailable' }) } })
    expect(await down.decode(wasmSpec(good), payload, good)).toEqual({ ok: false, reason: 'unavailable' })
    const busy = createDecoderRunner({ host: { request: async () => ({ ok: false, reason: 'busy' }) } })
    expect(await busy.decode(wasmSpec(good), payload, good)).toEqual({ ok: false, reason: 'unavailable' })
  })

  it('checks every vector and names the first that fails', async () => {
    const bytes = goodDecoder()
    const runner = createDecoderRunner({ host })
    const vector = (facts: string): { payload: string, facts: string } => ({ payload: hex([1, 2]), facts })
    expect(await runner.checkVectors(wasmSpec(bytes, [vector('Keep 1.2 kB')]), bytes)).toEqual({ ok: true })
    expect(await runner.checkVectors(wasmSpec(bytes, [vector('Keep 1.2 kB'), vector('Keep 9 kB')]), bytes)).toEqual({ ok: false, index: 1, reason: 'mismatch' })
    const looping = loopingDecoder()
    expect(await runner.checkVectors(wasmSpec(looping, [vector('x')]), looping)).toEqual({ ok: false, index: 0, reason: 'invalid' })
  })
})
