import { describe, expect, it } from 'vitest'
import { PAYMENTS_PRINCIPAL } from '../../../../broker/policy/principal.js'
import { LegError } from '../executor.js'
import { PortError } from '../ports.js'
import { createRouterPorts, signOver } from '../router-ports.js'
import type { RouterPortsDeps } from '../router-ports.js'

const SITE = 'https://shop.eth'
const PAYER = { origin: SITE, sender: 7 }
const signal = new AbortController().signal
const ADDRESS = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const TXID = `0x${'ab'.repeat(32)}`

interface Seen { principal: string, code: string, fn: string, args: readonly unknown[], options: { onBehalfOf?: string, sender?: number, background?: true } }

function rig (answer: (seen: Seen) => unknown, proven: RouterPortsDeps['provenRead'] = async () => ({ value: null, proven: true })) {
  const seen: Seen[] = []
  const reads: Array<{ fn: string, options: unknown }> = []
  const ports = createRouterPorts({
    callInternal: (async (principal: string, code: string, fn: string, args: readonly unknown[], options: Seen['options']) => {
      const call = { principal, code, fn, args, options }
      seen.push(call)
      const result = answer(call)
      if (result instanceof Error) throw result
      return result
    }) as RouterPortsDeps['callInternal'],
    provenRead: async (fn, args, options) => { reads.push({ fn, options }); return await proven(fn, args, options) }
  })(SITE)
  return { ports, seen, reads }
}

const failing = (code: string): Error => Object.assign(new Error(code), { code })

describe('the ports over the standards', () => {
  it('makes every call as the payments principal on behalf of the paying site', async () => {
    const r = rig(({ fn }) => {
      switch (fn) {
        case 'chainId': return 1
        case 'gasPrice': return '0x77359400'
        case 'maxPriorityFeePerGas': return '0x3b9aca00'
        case 'getAddresses': return [ADDRESS]
        default: return null
      }
    })
    const { eth } = r.ports
    expect(await eth.chainId(signal)).toBe(1)
    expect(await eth.address(PAYER, signal)).toBe(ADDRESS)
    expect(await eth.fees(signal)).not.toBeNull()
    expect(r.seen.length).toBeGreaterThan(3)
    for (const call of r.seen) {
      expect(call.principal).toBe(PAYMENTS_PRINCIPAL)
      expect(call.options.onBehalfOf).toBe(SITE)
    }
    expect(r.seen.find((call) => call.fn === 'getAddresses')?.options.sender).toBe(7)
    expect(r.seen.filter((call) => call.fn !== 'getAddresses').every((call) => call.code === 'ETH_NET_0_1_READONLY')).toBe(true)
  })

  it('puts a fee cap of twice the base fee and the tip, from the node\'s price and tip', async () => {
    const r = rig(({ fn }) => fn === 'gasPrice' ? '0x6fc23ac00' : '0x3b9aca00')
    expect(await r.ports.eth.fees(signal)).toEqual({ maxFeePerGas: 2n * (30_000_000_000n - 1_000_000_000n) + 1_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n })
    expect(await rig(() => failing('unavailable')).ports.eth.fees(signal)).toBeNull()
    expect(await rig(() => 'not a number').ports.eth.fees(signal)).toBeNull()
  })

  it('reads the receipt through the light client for the chain, and says whether it proved it', async () => {
    const receipt = { transactionHash: TXID, status: 1, blockNumber: 10, logs: [{ address: ADDRESS, topics: [TXID], data: Uint8Array.of(1), removed: false }] }
    const r = rig(() => null, async () => ({ value: receipt, proven: true }))
    expect(await r.ports.eth.receipt(TXID, 1, signal)).toEqual({ receipt: { transactionHash: TXID, status: 1, blockNumber: 10, logs: [{ address: ADDRESS, topics: [TXID], data: Uint8Array.of(1) }] }, verified: true })
    expect(await r.ports.eth.receipt(TXID, 11155111, signal)).toMatchObject({ verified: true })
    expect(r.reads.map((read) => (read.options as { network?: string }).network)).toEqual([undefined, 'sepolia'])
    for (const read of r.reads) expect(read.options).toMatchObject({ caller: PAYMENTS_PRINCIPAL, onBehalfOf: SITE })
    expect(r.seen).toHaveLength(0)
    await expect(r.ports.eth.receipt(TXID, 5, signal)).rejects.toBeInstanceOf(PortError)
    expect(await rig(() => null, async () => ({ value: null, proven: false })).ports.eth.receipt(TXID, 1, signal)).toBeNull()
    expect(await rig(() => null, async () => ({ value: receipt, proven: false })).ports.eth.receipt(TXID, 1, signal)).toMatchObject({ verified: false })
    await expect(rig(() => null, async () => { throw failing('unavailable') }).ports.eth.receipt(TXID, 1, signal)).rejects.toBeInstanceOf(PortError)
    await expect(rig(() => null, async () => ({ value: { transactionHash: TXID, logs: 'no' }, proven: true })).ports.eth.receipt(TXID, 1, signal)).rejects.toBeInstanceOf(PortError)
  })

  it('reads the input of a transaction through the light client for the chain, and says whether it proved it', async () => {
    const found = { hash: TXID, input: Uint8Array.of(7, 8), blockNumber: 10 }
    const r = rig(() => null, async () => ({ value: found, proven: true }))
    expect(await r.ports.eth.input(TXID, 1, signal)).toEqual({ transactionHash: TXID, input: Uint8Array.of(7, 8), verified: true })
    expect(await r.ports.eth.input(TXID, 11155111, signal)).toMatchObject({ verified: true })
    expect(r.reads.map((read) => [read.fn, (read.options as { network?: string }).network])).toEqual([['getTransaction', undefined], ['getTransaction', 'sepolia']])
    for (const read of r.reads) expect(read.options).toMatchObject({ caller: PAYMENTS_PRINCIPAL, onBehalfOf: SITE })
    await expect(r.ports.eth.input(TXID, 5, signal)).rejects.toBeInstanceOf(PortError)
    expect(await rig(() => null, async () => ({ value: null, proven: false })).ports.eth.input(TXID, 1, signal)).toBeNull()
    expect(await rig(() => null, async () => ({ value: found, proven: false })).ports.eth.input(TXID, 1, signal)).toMatchObject({ verified: false })
    await expect(rig(() => null, async () => { throw failing('unavailable') }).ports.eth.input(TXID, 1, signal)).rejects.toBeInstanceOf(PortError)
    await expect(rig(() => null, async () => ({ value: { hash: TXID, input: 'no' }, proven: true })).ports.eth.input(TXID, 1, signal)).rejects.toBeInstanceOf(PortError)
  })

  it('reads a failed read as a service that did not answer, whatever it said', async () => {
    const r = rig(() => failing('denied'))
    await expect(r.ports.eth.chainId(signal)).rejects.toMatchObject({ kind: 'unavailable' })
    await expect(r.ports.btc.confirmations('aa', signal)).rejects.toBeInstanceOf(PortError)
    await expect(rig(() => []).ports.eth.address(PAYER, signal)).rejects.toBeInstanceOf(PortError)
  })

  it('reads the address, the fee rate and the confirmations through the Bitcoin codes', async () => {
    const r = rig(({ fn }) => {
      switch (fn) {
        case 'estimateFees': return { fastest: 30, fast: 20, normal: 10, economy: 1 }
        case 'getTransaction': return { raw: Uint8Array.of(1), height: 5, confirmations: 3 }
        case 'getAddresses': return ['bc1qaddress']
        default: return null
      }
    })
    const { btc } = r.ports
    expect(await btc.address(PAYER, signal)).toBe('bc1qaddress')
    expect(await btc.feeRate(signal)).toBe(20)
    expect(await btc.confirmations('aa', signal)).toBe(3)
    for (const call of r.seen) expect(call).toMatchObject({ principal: PAYMENTS_PRINCIPAL, options: { onBehalfOf: SITE } })
    expect(await rig(() => null).ports.btc.confirmations('aa', signal)).toBeNull()
    expect(await rig(() => failing('unavailable')).ports.btc.feeRate(signal)).toBeNull()
  })

  it('signs on the paying tab, and tells the person\'s no from a wallet that could not ask', async () => {
    const signed = Uint8Array.of(1, 2, 3)
    const ok = rig(({ fn }) => fn === 'signTransaction' ? signed : null)
    expect(await ok.ports.sign.ethereum({ from: ADDRESS, to: ADDRESS, nonce: 1, gas: 21_000, maxFeePerGas: '0x1', maxPriorityFeePerGas: '0x1', chainId: 1 }, PAYER, signal)).toBe(signed)
    expect(ok.seen[0]).toMatchObject({ principal: PAYMENTS_PRINCIPAL, code: 'ETH_0_1', fn: 'signTransaction', options: { onBehalfOf: SITE, sender: 7 } })
    const code = async (answer: string): Promise<unknown> => (await rig(() => failing(answer)).ports.sign.ethereum({ from: ADDRESS, to: ADDRESS, nonce: 1, gas: 21_000, maxFeePerGas: '0x1', maxPriorityFeePerGas: '0x1', chainId: 1 }, PAYER, signal).catch((error: LegError) => error.kind))
    expect(await code('denied')).toBe('declined')
    expect(await code('closed')).toBe('cancelled')
    expect(await code('timeout')).toBe('cancelled')
    expect(await code('invalid')).toBe('refused')
    const background = rig(({ fn }) => fn === 'signTransaction' ? signed : null)
    await background.ports.sign.ethereum({ from: ADDRESS, to: ADDRESS, nonce: 1, gas: 21_000, maxFeePerGas: '0x1', maxPriorityFeePerGas: '0x1', chainId: 1 }, { origin: SITE, background: true }, signal)
    expect(background.seen[0]?.options).toMatchObject({ onBehalfOf: SITE, background: true })
    expect(background.seen[0]?.options.sender).toBeUndefined()
  })

  it('has the Account sign an operation on the paying tab, and takes no answer with no transaction or no name for it', async () => {
    const operation = { name: 'signTransaction', args: [Uint8Array.of(1)] }
    const over = async (answer: unknown, name: { id: string, spends?: readonly string[] } | undefined): Promise<{ result: unknown, seen: unknown[] }> => {
      const seen: unknown[] = []
      const callInternal = (async (_principal: string, code: string, fn: string, _args: unknown, options: Seen['options'] & { signed: (as: unknown) => void }) => {
        seen.push({ code, fn, sender: options.sender, onBehalfOf: options.onBehalfOf })
        if (name !== undefined) options.signed(name)
        return answer
      }) as unknown as RouterPortsDeps['callInternal']
      return { result: await signOver(callInternal)('BTC_0_1', operation, PAYER, signal).catch((error: LegError) => error.kind), seen }
    }
    const spends = [`${'11'.repeat(32)}:0`]
    const made = await over({ psbt: Uint8Array.of(1), txHex: '0a0b' }, { id: 'ab', spends })
    expect(made.result).toEqual({ raw: Uint8Array.of(10, 11), txid: 'ab', spends })
    expect(made.seen).toEqual([{ code: 'BTC_0_1', fn: 'signTransaction', sender: 7, onBehalfOf: SITE }])
    expect((await over({ psbt: Uint8Array.of(1), txHex: null }, { id: 'ab' })).result).toBe('refused')
    expect((await over({ psbt: Uint8Array.of(1), txHex: '0a0b' }, undefined)).result).toBe('refused')
  })

  it('has the Account sign a later step, which goes by the name its Crypto gave it, and takes none with no name', async () => {
    const step = async (answer: unknown, name?: string): Promise<{ made: unknown, seen: unknown[] }> => {
      const seen: unknown[] = []
      const callInternal = (async (principal: string, code: string, fn: string, args: unknown, options: Seen['options'] & { signed?: (as: unknown) => void }) => {
        seen.push({ principal, code, fn, args, sender: options.sender, onBehalfOf: options.onBehalfOf })
        if (answer instanceof Error) throw answer
        if (name !== undefined) options.signed?.({ id: name })
        return answer
      }) as unknown as RouterPortsDeps['callInternal']
      const { sign } = createRouterPorts({ callInternal, provenRead: async () => ({ value: null, proven: false }) })(SITE)
      return { made: await sign.leafSpend(Uint8Array.of(7), 3, { origin: 'https://other.eth', sender: 7 }, signal, 'm/1').catch((error: LegError) => error.kind), seen }
    }
    const { made, seen } = await step({ txHex: '0a0b' }, 'ab')
    expect(made).toEqual({ raw: Uint8Array.of(10, 11), txid: 'ab' })
    expect(seen).toEqual([{ principal: PAYMENTS_PRINCIPAL, code: 'BTC_0_1', fn: 'signLeafSpend', args: [Uint8Array.of(7), 3, 'm/1'], sender: 7, onBehalfOf: SITE }])
    expect((await step({ txHex: '0a0b' })).made).toBe('refused')
    expect((await step({ txHex: 'no' }, 'ab')).made).toBe('refused')
    expect((await step(failing('denied'))).made).toBe('declined')
  })
})
