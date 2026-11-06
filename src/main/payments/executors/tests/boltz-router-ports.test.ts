import { describe, expect, it } from 'vitest'
import { BoltzError } from '../../../../payments/clients/boltz.js'
import { createBoltzPorts, createRouterBoltzClient } from '../boltz-router-ports.js'
import { LegError } from '../executor.js'
import { PortError } from '../ports.js'
import type { RouterPortsDeps } from '../router-ports.js'

const SITE = 'https://shop.eth'
const signal = new AbortController().signal
const TXID = 'ab'.repeat(32)

interface Seen { principal: string, code: string, fn: string, args: readonly unknown[], options: { onBehalfOf?: string, sender?: number, background?: true } }

const failing = (code: string): Error => Object.assign(new Error(code), { code })

function rig (answer: (seen: Seen) => unknown) {
  const seen: Seen[] = []
  const callInternal = (async (principal: string, code: string, fn: string, args: readonly unknown[], options: Seen['options']) => {
    const call = { principal, code, fn, args, options }
    seen.push(call)
    const result = answer(call)
    if (result instanceof Error) throw result
    return result
  }) as RouterPortsDeps['callInternal']
  const ports = createBoltzPorts({ callInternal, provenRead: async () => ({ value: null, proven: true }), ownBitcoinAddresses: async (receive) => [receive] })(SITE)
  return { ports, seen, callInternal }
}

describe('the refund key and the refund signature', () => {
  it('asks the wallet\'s Bitcoin code for the key of an index, as the payments principal for the paying site', async () => {
    const r = rig(() => new Uint8Array(33).fill(2))
    expect(await r.ports.sign.refundKey(4, { origin: SITE, sender: 7 }, signal)).toEqual(new Uint8Array(33).fill(2))
    expect(r.seen).toEqual([{ principal: 'internal:payments', code: 'BTC_0_1', fn: 'swapRefundKey', args: [4], options: { onBehalfOf: SITE, signal, sender: 7 } }])
  })

  it('takes no key that is not 33 bytes, and a wallet that cannot answer is unavailable', async () => {
    const short = rig(() => new Uint8Array(32))
    await expect(short.ports.sign.refundKey(0, { origin: SITE }, signal)).rejects.toMatchObject({ kind: 'unavailable' })
    const gone = rig(() => failing('failed'))
    await expect(gone.ports.sign.refundKey(0, { origin: SITE }, signal)).rejects.toBeInstanceOf(LegError)
  })

  it('asks the signature of a refund on the paying tab, or over the wallet\'s page when there is none, and returns the finished transaction', async () => {
    const r = rig(() => ({ psbt: new Uint8Array(1), txHex: 'abcd' }))
    const psbt = Uint8Array.of(1, 2, 3)
    expect(await r.ports.sign.refund(psbt, 4, { origin: SITE, sender: 7 }, signal)).toEqual(Uint8Array.of(0xab, 0xcd))
    await r.ports.sign.refund(psbt, 4, { origin: SITE, background: true }, signal)
    expect(r.seen.map((call) => [call.code, call.fn, call.args, call.options.sender, call.options.background])).toEqual([
      ['BTC_0_1', 'signSwapRefund', [psbt, 4], 7, undefined],
      ['BTC_0_1', 'signSwapRefund', [psbt, 4], undefined, true]
    ])
  })

  it('names the path of the address a refund pays as the third argument, and leaves it out for the funding address', async () => {
    const r = rig(() => ({ psbt: new Uint8Array(1), txHex: 'abcd' }))
    const psbt = Uint8Array.of(1, 2, 3)
    await r.ports.sign.refund(psbt, 4, { origin: SITE, background: true }, signal, "m/84'/0'/0'/0/7")
    await r.ports.sign.refund(psbt, 4, { origin: SITE, background: true }, signal)
    expect(r.seen.map((call) => call.args)).toEqual([[psbt, 4, "m/84'/0'/0'/0/7"], [psbt, 4]])
  })

  it.each([
    ['denied', 'declined'],
    ['closed', 'cancelled'],
    ['invalid', 'refused'],
    ['timeout', 'cancelled']
  ])('tells a signature answered %s as %s', async (code, kind) => {
    const r = rig(() => failing(code))
    await expect(r.ports.sign.refund(Uint8Array.of(1), 0, { origin: SITE, background: true }, signal)).rejects.toMatchObject({ kind })
  })

  it('refuses a wallet answer that is not a hex transaction', async () => {
    const r = rig(() => ({ txHex: 'not hex' }))
    await expect(r.ports.sign.refund(Uint8Array.of(1), 0, { origin: SITE }, signal)).rejects.toMatchObject({ kind: 'refused' })
  })
})

describe('the chain a swap is read from', () => {
  it('reads the tip, the outputs, the history and the bytes through the person\'s Bitcoin node, never through the service', async () => {
    const r = rig(({ fn }) => {
      switch (fn) {
        case 'getBlockHeight': return 900_000
        case 'getUTXOs': return [{ txid: TXID, index: 1, sats: 50_000, height: null }]
        case 'getAddressHistory': return [{ txid: TXID, height: 5, sats: 50_000 }]
        case 'getTransaction': return { raw: Uint8Array.of(1, 2), height: 5, confirmations: 3 }
        default: return null
      }
    })
    expect(await r.ports.chain.tip(signal)).toBe(900_000)
    expect(await r.ports.chain.unspent('bc1pswap', signal)).toEqual([{ txid: TXID, index: 1, sats: 50_000 }])
    expect(await r.ports.chain.history('bc1pswap', signal)).toEqual([{ txid: TXID, sats: 50_000, height: 5 }])
    expect(await r.ports.chain.raw(TXID, signal)).toEqual(Uint8Array.of(1, 2))
    expect(r.seen.every((call) => call.code === 'BTC_NET_0_1_READONLY' && call.principal === 'internal:payments' && call.options.onBehalfOf === SITE)).toBe(true)
  })

  it.each([[null], [0], [-1], [undefined]])('lists a transaction the node gives the height %s as one no block has', async (height) => {
    const r = rig(({ fn }) => fn === 'getAddressHistory' ? [{ txid: TXID, height, sats: 50_000 }] : null)
    expect(await r.ports.chain.history('bc1pswap', signal)).toEqual([{ txid: TXID, sats: 50_000, height: null }])
  })

  it('says null for a transaction the node does not know, and fails with a port error when a read does not answer or is not what was asked', async () => {
    expect(await rig(() => null).ports.chain.raw(TXID, signal)).toBeNull()
    await expect(rig(() => failing('timeout')).ports.chain.tip(signal)).rejects.toBeInstanceOf(PortError)
    await expect(rig(() => 'high').ports.chain.tip(signal)).rejects.toBeInstanceOf(PortError)
    await expect(rig(() => [{ txid: 5 }]).ports.chain.history('bc1pswap', signal)).rejects.toBeInstanceOf(PortError)
    await expect(rig(() => [{ txid: TXID }]).ports.chain.history('bc1pswap', signal)).rejects.toBeInstanceOf(PortError)
    await expect(rig(() => [{ txid: TXID, index: -1, sats: 1 }]).ports.chain.unspent('bc1pswap', signal)).rejects.toBeInstanceOf(PortError)
  })
})

describe('the word of the service', () => {
  it('asks the Boltz node for a swap\'s status, and reads null when it does not know the swap', async () => {
    const known = rig(() => ({ status: 'invoice.paid' }))
    expect(await known.ports.service.status('Ab12Cd34', signal)).toBe('invoice.paid')
    expect(known.seen).toMatchObject([{ code: 'BOLTZ_NET_0_1', fn: 'swapStatus', args: ['Ab12Cd34'] }])
    expect(await rig(() => null).ports.service.status('Ab12Cd34', signal)).toBeNull()
  })

  it('fails with a port error when the node cannot answer', async () => {
    await expect(rig(() => failing('unavailable')).ports.service.status('Ab12Cd34', signal)).rejects.toBeInstanceOf(PortError)
  })
})

describe('the facilitator\'s client of the service', () => {
  const client = (answer: (seen: Seen) => unknown) => {
    const r = rig(answer)
    return { ...r, client: createRouterBoltzClient(() => r.callInternal, SITE) }
  }

  it('asks the pairs, makes a swap and follows it through the Boltz node as the payments principal', async () => {
    const r = client(({ fn }) => fn === 'swapStatus' ? null : { fn })
    await r.client.pairs({ signal })
    await r.client.createSubmarine({ invoice: 'lnbc1q', refundPublicKey: `02${'ab'.repeat(32)}`, pairHash: 'cd'.repeat(32) }, { signal })
    expect(await r.client.swapStatus('Ab12Cd34', { signal })).toBeNull()
    expect(r.seen.map((call) => [call.principal, call.code, call.fn, call.options.onBehalfOf])).toEqual([
      ['internal:payments', 'BOLTZ_NET_0_1', 'pairs', SITE],
      ['internal:payments', 'BOLTZ_NET_0_1', 'createSubmarine', SITE],
      ['internal:payments', 'BOLTZ_NET_0_1', 'swapStatus', SITE]
    ])
  })

  it('tells a refusal of the request as invalid and every other failure as unavailable', async () => {
    await expect(client(() => failing('invalid')).client.pairs()).rejects.toMatchObject({ name: 'BoltzError', failure: 'invalid' })
    await expect(client(() => failing('timeout')).client.pairs()).rejects.toMatchObject({ name: 'BoltzError', failure: 'unavailable' })
    await expect(client(() => 5).client.pairs()).rejects.toBeInstanceOf(BoltzError)
  })

  it('looks the router up at each call, so it exists before the standards have started', async () => {
    const early = createRouterBoltzClient(() => { throw failing('unavailable') }, SITE)
    await expect(early.pairs()).rejects.toMatchObject({ failure: 'unavailable' })
  })
})
