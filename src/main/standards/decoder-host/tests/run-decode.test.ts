import { describe, expect, it } from 'vitest'
import { runDecode } from '../run-decode.js'
import { decoderModule, goodDecoder, importingDecoder, loopingDecoder, overlongDecoder, trappingDecoder, unboundedDecoder } from './wasm-fixtures.js'

const payload = Uint8Array.from([1, 2, 3])
const job = (module: Uint8Array, name = 'decode'): { module: Uint8Array, export: string, payload: Uint8Array } => ({ module, export: name, payload })

describe('runDecode', () => {
  it('answers the facts a decoder writes', async () => {
    expect(await runDecode(job(goodDecoder()))).toEqual({ ok: true, lines: ['Keep 1.2 kB'] })
  })

  it('refuses a module that imports anything, and one whose memory has no maximum', async () => {
    expect(await runDecode(job(importingDecoder()))).toEqual({ ok: false, reason: 'invalid' })
    expect(await runDecode(job(unboundedDecoder()))).toEqual({ ok: false, reason: 'invalid' })
  })

  it('terminates a decoder that never returns at the deadline, and the next decode answers at once', async () => {
    const started = Date.now()
    expect(await runDecode(job(loopingDecoder()))).toEqual({ ok: false, reason: 'timeout' })
    const stopped = Date.now() - started
    expect(stopped).toBeGreaterThanOrEqual(240)
    expect(stopped).toBeLessThan(1_000)
    const next = Date.now()
    expect(await runDecode(job(goodDecoder()))).toEqual({ ok: true, lines: ['Keep 1.2 kB'] })
    expect(Date.now() - next).toBeLessThan(1_000)
  })

  it('refuses a decoder that traps, one that lacks the named export, and output past its memory', async () => {
    expect(await runDecode(job(trappingDecoder()))).toEqual({ ok: false, reason: 'invalid' })
    expect(await runDecode(job(goodDecoder(), 'other'))).toEqual({ ok: false, reason: 'invalid' })
    expect(await runDecode(job(overlongDecoder()))).toEqual({ ok: false, reason: 'invalid' })
  })

  it('refuses output that is not UTF-8 or states nothing', async () => {
    expect(await runDecode(job(decoderModule({ rawOutput: [2, 0, 0, 0, 0xc3, 0x28] })))).toEqual({ ok: false, reason: 'invalid' })
    expect(await runDecode(job(decoderModule({ rawOutput: [0, 0, 0, 0] })))).toEqual({ ok: false, reason: 'invalid' })
  })

  it('cleans the output: controls and bidirectional marks are spelled, and it is cut to 8 lines of 200 characters as drawn, each ending in a mark', async () => {
    const lines = Array.from({ length: 12 }, (_unused, index) => `line ${String(index)}\u202e\u0007${'x'.repeat(300)}`)
    const answer = await runDecode(job(decoderModule({ facts: lines.join('\n') })))
    expect(answer.ok).toBe(true)
    if (!answer.ok) return
    expect(answer.lines).toHaveLength(8)
    expect(answer.lines[0]).toMatch(/^line 0\\u\{202e\}\\u\{7\}x+\.\.\.$/)
    expect(answer.lines.every((line) => Array.from(line).length === 200)).toBe(true)
  })
})
