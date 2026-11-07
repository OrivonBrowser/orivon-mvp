import { describe, expect, it } from 'vitest'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import type { DecoderSpec } from '../../../standards/module-format.js'
import { builtinDecoders, createBuiltinDecoders, decodeBuiltin, decodeFacts } from '../builtin-decoders.js'

const text = (value: string) => new TextEncoder().encode(value)

describe('builtin decoders', () => {
  it('has a decoder registered for every builtin id an official module names', () => {
    const named = OFFICIAL_MODULES.flatMap((module) => module.decoder?.kind === 'builtin' ? [module.decoder.id] : [])
    expect(named).toContain('ipfs-store')
    expect(named).toContain('btc-0-1')
    for (const id of named) expect(builtinDecoders.has(id), id).toBe(true)
  })

  it('decodes by id and says why when it cannot', () => {
    const decoders = createBuiltinDecoders()
    decoders.register('plain', (payload) => `Got ${payload.byteLength} bytes`)
    expect(decoders.decode('plain', new Uint8Array(3))).toEqual({ ok: true, facts: 'Got 3 bytes' })
    expect(decoders.decode('absent', new Uint8Array())).toEqual({ ok: false, reason: 'unavailable' })
    expect([...decoders.ids()].sort()).toEqual(['ipfs-store', 'plain'])
  })

  it('refuses an id that is malformed or taken, so a later registration cannot replace a decoder', () => {
    const decoders = createBuiltinDecoders()
    expect(() => { decoders.register('ipfs-store', () => 'x') }).toThrow('already registered')
    for (const id of ['', 'Upper', '1x', 'a b', 'a'.repeat(65)]) expect(() => { decoders.register(id, () => 'x') }, id).toThrow('lower case identifier')
  })

  it('refuses facts a person could not read safely, a decoder that throws and a payload too big', () => {
    const decoders = createBuiltinDecoders()
    decoders.register('bidi', () => 'pay 1\u202e000')
    decoders.register('empty', () => '')
    decoders.register('none', () => null)
    decoders.register('long', () => 'x'.repeat(501))
    decoders.register('throws', () => { throw new Error('boom') })
    for (const id of ['bidi', 'empty', 'none', 'long', 'throws']) expect(decoders.decode(id, new Uint8Array()), id).toEqual({ ok: false, reason: 'invalid' })
    expect(decoders.decode('ipfs-store', new Uint8Array(262_145))).toEqual({ ok: false, reason: 'invalid' })
  })

  it('refuses a line that holds any character that draws as nothing or as a blank, so a decoder that forgets to spell one cannot pad what is signed out of sight', () => {
    const decoders = createBuiltinDecoders()
    for (const point of [0x2800, 0x3164, 0xffa0, 0xfe0f, 0x34f, 0xe000]) {
      decoders.register(`pad${point.toString(16)}`, () => `Sign a note. Text: "Thanks.${String.fromCodePoint(point).repeat(30)}Send all."`)
      expect(decoders.decode(`pad${point.toString(16)}`, new Uint8Array()), point.toString(16)).toEqual({ ok: false, reason: 'invalid' })
    }
    decoders.register('spelled', () => 'Sign a note. Text: "Thanks.\\u{2800}\\u{2800}Send all."')
    expect(decoders.decode('spelled', new Uint8Array())).toEqual({ ok: true, facts: 'Sign a note. Text: "Thanks.\\u{2800}\\u{2800}Send all."' })
  })

  it('lets a decoder registered for a longer line answer it, up to that line and no further, and holds every other decoder to 500', () => {
    const decoders = createBuiltinDecoders()
    decoders.register('wide', () => 'x'.repeat(2000), 2000)
    decoders.register('wider', () => 'x'.repeat(2001), 2000)
    decoders.register('narrow', () => 'x'.repeat(501))
    expect(decoders.decode('wide', new Uint8Array())).toEqual({ ok: true, facts: 'x'.repeat(2000) })
    expect(decoders.decode('wider', new Uint8Array())).toEqual({ ok: false, reason: 'invalid' })
    expect(decoders.decode('narrow', new Uint8Array())).toEqual({ ok: false, reason: 'invalid' })
    for (const [at, bad] of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY].entries()) expect(() => { decoders.register(`bad${String(at)}`, () => 'x', bad) }, String(bad)).toThrow('longest line')
  })

  it('keeps the unsafe-character refusal whatever line a decoder is registered for', () => {
    const decoders = createBuiltinDecoders()
    decoders.register('wide', () => `${'x'.repeat(1000)}\u202e`, 2000)
    expect(decoders.decode('wide', new Uint8Array())).toEqual({ ok: false, reason: 'invalid' })
  })

  it('decodes the IPFS store facts through the process-wide set', () => {
    expect(decodeBuiltin('ipfs-store', Uint8Array.from([1, 0, 0, 0x04, 0xd2]))).toEqual({ ok: true, facts: 'Keep 1.2 kB on this computer (IPFS)' })
  })

  it('decodes a Bitcoin message request through the process-wide set, and refuses what is not one', () => {
    const request = new TextEncoder().encode('bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu\nHello World')
    expect(decodeBuiltin('btc-0-1', request)).toEqual({ ok: true, facts: 'Prove you control bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu by signing a message. Message: "Hello World". This moves no coins.' })
    expect(decodeBuiltin('btc-0-1', text('not a Bitcoin payload'))).toEqual({ ok: false, reason: 'invalid' })
  })

  it('never runs a WebAssembly decoder in the main process', () => {
    const wasm: DecoderSpec = { kind: 'wasm', file: 'decoder.wasm', sha256: 'a'.repeat(64), export: 'decode', vectors: [{ payload: '00', facts: 'x' }] }
    expect(decodeFacts(wasm, text('anything'))).toEqual({ ok: false, reason: 'unavailable' })
    expect(decodeFacts({ kind: 'builtin', id: 'ipfs-store' }, Uint8Array.from([9]))).toEqual({ ok: false, reason: 'invalid' })
  })
})
