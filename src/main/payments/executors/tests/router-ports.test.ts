import { describe, expect, it } from 'vitest'
import { PAYMENTS_PRINCIPAL } from '../../../../broker/policy/principal.js'
import { LegError } from '../executor.js'
import { PortError } from '../ports.js'
import { unreadableAnswer } from '../../../standards/standard-router.js'
import { createRouterPorts } from '../router-ports.js'
import type { RouterPortsDeps } from '../router-ports.js'

const SITE = 'https://shop.eth'
const PAYER = { origin: SITE, sender: 7 }
const signal = new AbortController().signal
const ADDRESS = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const TXID = `0x${'ab'.repeat(32)}`

interface Seen { principal: string, code: string, fn: string, args: readonly unknown[], options: { onBehalfOf?: string, sender?: number, background?: true } }

function rig (answer: (seen: Seen) => unknown, proven: RouterPortsDeps['provenRead'] = async () => ({ value: null, proven: true }), own: RouterPortsDeps['ownBitcoinAddresses'] = async (receive) => [receive]) {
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
    provenRead: async (fn, args, options) => { reads.push({ fn, options }); return await proven(fn, args, options) },
    ownBitcoinAddresses: own
  })(SITE)
  return { ports, seen, reads }
}

const failing = (code: string): Error => Object.assign(new Error(code), { code })

describe('the ports over the standards', () => {
  it('makes every call as the payments principal on behalf of the paying site', async () => {
    const r = rig(({ fn }) => {
      switch (fn) {
        case 'chainId': return 1
        case 'getBalance': return '0xde0b6b3a7640000'
        case 'getTransactionCount': return 5
        case 'estimateGas': return 21_000
        case 'gasPrice': return '0x77359400'
        case 'maxPriorityFeePerGas': return '0x3b9aca00'
        case 'getTransaction': return null
        case 'call': return { data: new Uint8Array(32).fill(0, 0, 31).fill(9, 31), revert: null, offchainLookup: null }
        case 'getAddresses': return [ADDRESS]
        case 'sendRawTransaction': return TXID
        default: return null
      }
    })
    const { eth } = r.ports
    expect(await eth.chainId(signal)).toBe(1)
    expect(await eth.address(PAYER, signal)).toBe(ADDRESS)
    expect(await eth.balance(ADDRESS, signal)).toBe(10n ** 18n)
    expect(await eth.tokenBalance('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', ADDRESS, signal)).toBe(9n)
    expect(await eth.transactionCount(ADDRESS, signal)).toBe(5)
    expect(await eth.estimateGas({ from: ADDRESS, to: ADDRESS, value: 5n }, signal)).toBe(21_000)
    expect(await eth.isKnown(TXID, signal)).toBe(false)
    expect(await eth.send(Uint8Array.of(1), signal)).toBe(TXID)
    expect(r.seen.length).toBeGreaterThan(7)
    for (const call of r.seen) {
      expect(call.principal).toBe(PAYMENTS_PRINCIPAL)
      expect(call.options.onBehalfOf).toBe(SITE)
    }
    expect(r.seen.find((call) => call.fn === 'getAddresses')?.options.sender).toBe(7)
    expect(r.seen.find((call) => call.fn === 'sendRawTransaction')?.code).toBe('ETH_NET_0_1')
    expect(r.seen.filter((call) => call.fn !== 'sendRawTransaction' && call.fn !== 'getAddresses').every((call) => call.code === 'ETH_NET_0_1_READONLY')).toBe(true)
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

  it('tells a refused send from one whose outcome is unknown and from one that sent nothing', async () => {
    const kind = async (code: string): Promise<unknown> => (await rig(() => failing(code)).ports.eth.send(Uint8Array.of(1), signal).catch((error: PortError) => error.kind))
    expect(await kind('invalid')).toBe('rejected')
    expect(await kind('timeout')).toBe('unknown')
    expect(await kind('closed')).toBe('unknown')
    expect(await kind('unavailable')).toBe('unavailable')
    expect(await kind('limit')).toBe('unavailable')
    const btc = async (code: string): Promise<unknown> => (await rig(() => failing(code)).ports.btc.send(Uint8Array.of(1), signal).catch((error: PortError) => error.kind))
    expect(await btc('invalid')).toBe('rejected')
    expect(await btc('timeout')).toBe('unknown')
    expect(await btc('closed')).toBe('unknown')
  })

  it('reads a reply the router could not read as a send whose outcome is unknown, not as a refusal', async () => {
    const unreadable = (): Error => unreadableAnswer(failing('invalid'))
    expect(await rig(() => unreadable()).ports.eth.send(Uint8Array.of(1), signal).catch((error: PortError) => error.kind)).toBe('unknown')
    expect(await rig(() => unreadable()).ports.btc.send(Uint8Array.of(1), signal).catch((error: PortError) => error.kind)).toBe('unknown')
  })

  it('reads a send that was answered with something else than a transaction id as one whose outcome is unknown', async () => {
    expect(await rig(() => 7).ports.eth.send(Uint8Array.of(1), signal).catch((error: PortError) => error.kind)).toBe('unknown')
    expect(await rig(() => null).ports.btc.send(Uint8Array.of(1), signal).catch((error: PortError) => error.kind)).toBe('unknown')
  })

  it('reads the coins of the receive address and of its change address, and offers none that is still in the pool', async () => {
    const r = rig(({ args }) => args[0] === 'bc1qchange'
      ? [{ txid: '22'.repeat(32), index: 0, sats: 900, height: 9 }, { txid: '33'.repeat(32), index: 0, sats: 50, height: null }]
      : [{ txid: '11'.repeat(32), index: 1, sats: 5000, height: 7 }, { txid: '44'.repeat(32), index: 0, sats: 70, height: null }], undefined, async (receive) => [receive, 'bc1qchange'])
    expect(await r.ports.btc.coins('bc1qaddress', signal)).toEqual([
      { txid: '11'.repeat(32), index: 1, sats: 5000, address: 'bc1qaddress' },
      { txid: '22'.repeat(32), index: 0, sats: 900, address: 'bc1qchange' }
    ])
    expect(r.seen.map((call) => call.args[0])).toEqual(['bc1qaddress', 'bc1qchange'])
  })

  it('reads a failed read as a service that did not answer, whatever it said', async () => {
    const r = rig(() => failing('denied'))
    await expect(r.ports.eth.chainId(signal)).rejects.toMatchObject({ kind: 'unavailable' })
    await expect(r.ports.eth.balance(ADDRESS, signal)).rejects.toBeInstanceOf(PortError)
    await expect(r.ports.btc.coins(ADDRESS, signal)).rejects.toBeInstanceOf(PortError)
    await expect(rig(() => ({ data: null, revert: null, offchainLookup: null })).ports.eth.tokenBalance(ADDRESS, ADDRESS, signal)).rejects.toBeInstanceOf(PortError)
    await expect(rig(() => []).ports.eth.address(PAYER, signal)).rejects.toBeInstanceOf(PortError)
  })

  it('reads the coins, the fee rate, the confirmations and builds through the Bitcoin codes', async () => {
    const r = rig(({ fn }) => {
      switch (fn) {
        case 'getUTXOs': return [{ txid: '11'.repeat(32), index: 1, sats: 5000, height: 7 }]
        case 'estimateFees': return { fastest: 30, fast: 20, normal: 10, economy: 1 }
        case 'getTransaction': return { raw: Uint8Array.of(1), height: 5, confirmations: 3 }
        case 'getAddresses': return ['bc1qaddress']
        case 'buildTransaction': return { psbt: Uint8Array.of(7), feeSats: 1, changeSats: 2, changeAddress: 'bc1qchange' }
        default: return null
      }
    })
    const { btc } = r.ports
    expect(await btc.address(PAYER, signal)).toBe('bc1qaddress')
    const coins = await btc.coins('bc1qaddress', signal)
    expect(coins).toEqual([{ txid: '11'.repeat(32), index: 1, sats: 5000, address: 'bc1qaddress' }])
    expect(await btc.feeRate(signal)).toBe(20)
    expect(await btc.confirmations('aa', signal)).toBe(3)
    expect(await btc.build([{ address: 'bc1qpayee', amountSats: 100 }], 20, coins, PAYER, signal)).toEqual({ psbt: Uint8Array.of(7), changeAddress: 'bc1qchange' })
    for (const call of r.seen) expect(call).toMatchObject({ principal: PAYMENTS_PRINCIPAL, options: { onBehalfOf: SITE } })
    expect(r.seen.find((call) => call.fn === 'buildTransaction')?.args).toEqual([[{ address: 'bc1qpayee', amountSats: 100 }], 20, coins])
    expect(await rig(() => null).ports.btc.confirmations('aa', signal)).toBeNull()
    expect(await rig(() => failing('unavailable')).ports.btc.feeRate(signal)).toBeNull()
  })

  it('reads what spends an output through the Bitcoin read code, and takes no answer that names no spender', async () => {
    const spender = 'd'.repeat(64)
    const answers: Record<string, unknown> = {
      '0': { spent: false, txid: null, height: null, confirmations: 0 },
      '1': { spent: true, txid: spender, height: 5, confirmations: 3 },
      '2': { spent: true, txid: null, height: 5, confirmations: 3 },
      '3': { spent: true, txid: spender, height: 5, confirmations: -1 },
      '4': { confirmations: 3 }
    }
    const r = rig(({ fn, args }) => fn === 'getOutspend' ? answers[String(args[1])] ?? null : null)
    const { btc } = r.ports
    expect(await btc.outspend('aa', 0, signal)).toEqual({ spent: false })
    expect(await btc.outspend('aa', 1, signal)).toEqual({ spent: true, txid: spender, confirmations: 3 })
    expect(await btc.outspend('aa', 9, signal)).toBeNull()
    for (const index of [2, 3, 4]) await expect(btc.outspend('aa', index, signal)).rejects.toMatchObject({ kind: 'unavailable' })
    expect(r.seen[0]).toMatchObject({ principal: PAYMENTS_PRINCIPAL, code: 'BTC_NET_0_1_READONLY', fn: 'getOutspend', args: ['aa', 0], options: { onBehalfOf: SITE } })
    await expect(rig(() => failing('unavailable')).ports.btc.outspend('aa', 0, signal)).rejects.toMatchObject({ kind: 'unavailable' })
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
    const btc = rig(({ fn }) => fn === 'signTransaction' ? { psbt: Uint8Array.of(1), txHex: '0a0b' } : null)
    expect(await btc.ports.sign.bitcoin(Uint8Array.of(1), PAYER, signal)).toEqual(Uint8Array.of(10, 11))
    expect(btc.seen[0]).toMatchObject({ code: 'BTC_0_1', options: { sender: 7 } })
    await expect(rig(() => ({ psbt: Uint8Array.of(1), txHex: null })).ports.sign.bitcoin(Uint8Array.of(1), PAYER, signal)).rejects.toBeInstanceOf(LegError)
  })
})
