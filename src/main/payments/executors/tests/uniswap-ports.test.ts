import { describe, expect, it } from 'vitest'
import { PAYMENTS_PRINCIPAL } from '../../../../broker/policy/principal.js'
import type { RouterPortsDeps } from '../router-ports.js'
import { PortError } from '../ports.js'
import { createCallPort } from '../uniswap-ports.js'

const SITE = 'https://shop.eth'
const TO = '0xBA12222222228d8Ba445958a75a0704d566BF2C8'
const DATA = Uint8Array.of(1, 2, 3)
const signal = new AbortController().signal

type Reads = Array<{ fn: string, args: readonly unknown[], options: Parameters<RouterPortsDeps['provenRead']>[2] }>

function rig (answer: (fn: string) => Awaited<ReturnType<RouterPortsDeps['provenRead']>> | Error) {
  const reads: Reads = []
  const provenRead: RouterPortsDeps['provenRead'] = async (fn, args, options) => {
    reads.push({ fn, args, options })
    const result = answer(fn)
    if (result instanceof Error) throw result
    return result
  }
  return { reads, port: createCallPort(provenRead, SITE) }
}

describe('the call port of the Uniswap facilitator', () => {
  it('reads through the light client as the payments principal for the paying site, and answers the call data of a proven read', async () => {
    const answer = Uint8Array.of(9, 9)
    const r = rig(() => ({ value: { data: answer, revert: null, offchainLookup: null }, proven: true }))
    expect(await r.port(TO, DATA, signal)).toBe(answer)
    expect(r.reads).toHaveLength(1)
    expect(r.reads[0]).toMatchObject({ fn: 'call', args: [{ to: TO, data: DATA }, 'latest'], options: { caller: PAYMENTS_PRINCIPAL, onBehalfOf: SITE, signal } })
    expect(r.reads[0]?.options.network).toBeUndefined()
  })

  it('is unavailable for an answer the light client did not prove, which a node ahead of it in the person\'s order could have written', async () => {
    const r = rig(() => ({ value: { data: Uint8Array.of(7), revert: null, offchainLookup: null }, proven: false }))
    await expect(r.port(TO, DATA, signal)).rejects.toMatchObject({ name: 'PortError', kind: 'unavailable' })
  })

  it('is unavailable for a revert, an offchain lookup, an empty answer and a read that fails', async () => {
    for (const value of [{ data: null, revert: Uint8Array.of(1), offchainLookup: null }, { data: null, revert: null, offchainLookup: Uint8Array.of(2) }, null, undefined, 'data']) {
      await expect(rig(() => ({ value, proven: true })).port(TO, DATA, signal)).rejects.toBeInstanceOf(PortError)
    }
    await expect(rig(() => new Error('no provider can answer')).port(TO, DATA, signal)).rejects.toMatchObject({ kind: 'unavailable' })
  })
})
