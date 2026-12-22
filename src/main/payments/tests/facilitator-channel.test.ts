import { bytesToHex } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import { PERMIT2 } from '../../../wallet/eth/eth-known.js'
import { encodeApprove } from '../../../wallet/eth/thorchain-calls.js'
import { UNISWAP_DEPLOYMENTS } from '../../../wallet/eth/uniswap-contracts.js'
import { MULTICALL3 } from '../../../wallet/eth/eth-token-calls.js'
import { ATTACKER, channelRig, CONTRACT, DAI, DAI_INPUT, ETH_INPUT, OUTPUT, preparedFor, quoteFor, ROW, USDC, wireAsset } from '../executors/tests/channel-rig.js'
import { ETH_ADDRESS, FEES, NOW, PAYEE } from '../executors/tests/rig.js'
import { ethereumAsset } from '../../../payments/assets.js'
import { FeeUnreadable } from '../../../payments/facilitator.js'
import { createChannelMemory, legKey, readStatus, stepsKey, stepWords } from '../facilitator-channel.js'

const ETH = ethereumAsset('mainnet', 'ETH')
const UNISWAP_ROUTER = UNISWAP_DEPLOYMENTS[0]?.router ?? ''

const sign = (to: string, value: bigint, data: string): Record<string, unknown> => ({ kind: 'sign', standard: 'ETH_0_1', request: { chainId: 1, to, value: value.toString(), data } })

describe('the facilitator an installed payment integration is', () => {
  it('is the row\'s id and origin, with the mechanisms and the pairs its manifest declared', () => {
    const r = channelRig()
    expect(r.facilitator).toMatchObject({ id: ROW.id, origin: 'https://testswap.eth', mechanisms: ['swap'] })
    expect(r.facilitator.serves?.({ code: 'ETH_0_1', asset: 'ETH' }, { code: 'ETH_0_1', asset: 'USDC' })).toBe(true)
    expect(r.facilitator.serves?.({ code: 'ETH_0_1', asset: 'USDC' }, { code: 'ETH_0_1', asset: 'ETH' })).toBe(false)
    expect(r.facilitator.serves?.({ code: 'ETH_0_1', asset: 'ETH' }, { code: 'ETH_0_1', asset: 'DAI' })).toBe(false)
  })

  it('asks for a quote with the pair and the amount and nothing else: no address, no asker, no reference', async () => {
    const r = channelRig()
    await r.facilitator.quote(r.request())
    expect(r.world.calls).toHaveLength(1)
    expect(r.world.calls[0]).toEqual({ fn: 'quote', args: [{ from: wireAsset('ETH'), to: wireAsset('USDC'), amount: OUTPUT.toString() }] })
  })

  it('reads the answer into a leg of its own provider, with the score it is given by the browser alone', async () => {
    const r = channelRig()
    r.world.quote = () => [quoteFor('ETH', { score: 100, provider: 'https://elsewhere.example', facilitator: 'builtin:direct-transfer', mechanism: 'swap' })]
    const [leg] = await r.facilitator.quote(r.request())
    expect(leg).toMatchObject({ mechanism: 'swap', input: ETH_INPUT, output: OUTPUT, target: CONTRACT, custody: 'custodial', whoCanStop: ['provider'] })
    expect(Object.keys(leg ?? {})).not.toContain('score')
    expect(Object.keys(leg ?? {})).not.toContain('provider')
    const checked = (await r.confirm()).leg
    expect(checked).toMatchObject({ facilitator: ROW.id, provider: 'https://testswap.eth', score: 'not-rated' })
  })

  it('states the gas of its signatures from the browser\'s own cap for each and the going fee, whatever the answer says of it', async () => {
    const r = channelRig()
    r.world.quote = () => [quoteFor('ETH', { network: { kind: 'gas', asset: wireAsset('ETH'), amount: '0' } })]
    expect((await r.facilitator.quote(r.request()))[0]?.network).toEqual({ kind: 'gas', asset: ETH, amount: 700_000n * FEES.maxFeePerGas })
    r.world.from = 'DAI'
    r.world.quote = () => [quoteFor('DAI')]
    expect((await r.facilitator.quote(r.request('DAI')))[0]?.network).toEqual({ kind: 'gas', asset: ETH, amount: 2n * 700_000n * FEES.maxFeePerGas })
  })

  it('offers no leg while the fee node does not answer, since the gas of its signatures could not be reserved', async () => {
    const r = channelRig()
    r.eth.world.fees = null
    await expect(r.facilitator.quote(r.request())).rejects.toBeInstanceOf(FeeUnreadable)
  })

  it('offers no leg while the node asks a fee above what the browser pays', async () => {
    const r = channelRig()
    r.eth.world.fees = { maxFeePerGas: 10n ** 12n, maxPriorityFeePerGas: 1n }
    await expect(r.facilitator.quote(r.request())).rejects.toBeInstanceOf(FeeUnreadable)
  })

  it('drops a leg for another pair, a mechanism or pair it did not declare, and counts both against it', async () => {
    const r = channelRig()
    r.world.quote = () => [quoteFor('ETH', { to: wireAsset('DAI') }), quoteFor('ETH', { mechanism: 'bridge' }), quoteFor('ETH')]
    const legs = await r.facilitator.quote(r.request())
    expect(legs).toHaveLength(1)
    expect(r.world.strikes).toEqual(['answered a leg for another pair than the one asked', 'answered a leg it did not declare at install'])
  })

  it.each([
    ['a fee that is not a decimal', { fee: { asset: wireAsset('USDC'), amount: '0.90' } }],
    ['a quote that ends in a day', { expiresAt: NOW + 86_400_000 }],
    ['a quote that has ended', { expiresAt: NOW - 1 }],
    ['an output below what was asked', { output: (OUTPUT - 1n).toString() }],
    ['a worst duration of a month', { duration: { expected: 120, worst: 30 * 86_400 } }],
    ['a worst duration below the expected one', { duration: { expected: 600, worst: 60 } }],
    ['an explanation with a control character', { ifItFails: 'Funds are safe.\u0007' }],
    ['an explanation that is far too long', { ifItFails: 'x'.repeat(301) }],
    ['a custody that is not one', { custody: 'trust-me' }],
    ['a contract that is not an address', { contracts: ['0x1234'], target: '0x1234' }],
    ['a target it did not name as a contract', { target: ATTACKER }],
    ['the output token among its contracts', { contracts: [CONTRACT, USDC] }],
    ['Multicall3 among its contracts', { contracts: [CONTRACT, MULTICALL3] }],
    ['more signatures than a payment may need', { steps: 5 }],
    ['no signatures', { steps: 0 }]
  ])('drops a leg with %s', async (_name, over) => {
    const r = channelRig()
    r.world.quote = () => [quoteFor('ETH', over)]
    expect(await r.facilitator.quote(r.request())).toEqual([])
  })

  it.each([
    ['Permit2', { contracts: [CONTRACT, PERMIT2] }],
    ['a router the browser\'s decoders read', { contracts: [UNISWAP_ROUTER], target: UNISWAP_ROUTER }]
  ])('keeps a leg that names %s, which the rules for each signature then hold', async (_name, over) => {
    const r = channelRig()
    r.world.quote = () => [quoteFor('ETH', over)]
    expect(await r.facilitator.quote(r.request())).toHaveLength(1)
  })

  it('quotes nothing when the row is off or gone', async () => {
    const r = channelRig()
    r.setRow({ ...ROW, state: 'off' })
    expect(await r.facilitator.quote(r.request())).toEqual([])
    r.setRow(undefined)
    expect(await r.facilitator.quote(r.request())).toEqual([])
    expect(r.world.calls).toEqual([])
  })

  it('reads no more of an answer than a handful of legs', async () => {
    const r = channelRig()
    r.world.quote = () => Array.from({ length: 200 }, () => quoteFor('ETH'))
    expect((await r.facilitator.quote(r.request())).length).toBeLessThanOrEqual(16)
  })

  it('treats an answer that is not an object holding a list of legs as no legs', async () => {
    const r = channelRig()
    r.world.quote = () => ({ legs: 'none' })
    expect(await r.facilitator.quote(r.request())).toEqual([])
  })
})

describe('what is asked of the facilitator after Pay', () => {
  it('sends the quote it made, the destination and the refund address, and answers the leg with the contract the quote named', async () => {
    const r = channelRig()
    const asked = r.request()
    const [quoted] = await r.facilitator.quote(asked)
    expect(quoted).toBeDefined()
    const leg = (await r.confirm(PAYEE)).leg
    const prepared = await r.facilitator.prepare(leg, { destination: PAYEE, refund: { kind: 'address', address: ETH_ADDRESS } })
    const call = r.world.calls.filter((entry) => entry.fn === 'prepare').at(-1)
    expect(call?.args[1]).toEqual({ destination: PAYEE, refundAddress: ETH_ADDRESS })
    expect(call?.args[0]).toMatchObject({ mechanism: 'swap', input: ETH_INPUT.toString(), output: OUTPUT.toString(), contracts: [CONTRACT], steps: 1 })
    expect(prepared).toEqual({ input: ETH_INPUT, output: OUTPUT, fee: { asset: { code: 'ETH_0_1', asset: 'USDC' }, amount: 900_000n }, target: CONTRACT })
  })

  it('asks for the quote again when the browser no longer remembers it, and prepares only a leg that stands as it was', async () => {
    const r = channelRig()
    const leg = (await r.confirm()).leg
    const fresh = channelRig()
    fresh.world.calls.length = 0
    const prepared = await fresh.facilitator.prepare(leg, { destination: PAYEE })
    expect(fresh.world.calls.map((entry) => entry.fn)).toEqual(['quote', 'prepare'])
    expect(prepared.target).toBe(CONTRACT)
    const changed = channelRig()
    changed.world.quote = () => [quoteFor('ETH', { output: (OUTPUT + 1n).toString() })]
    await expect(changed.facilitator.prepare(leg, { destination: PAYEE })).rejects.toThrow(/no longer offers/)
  })

  it('prepares again, without a second quote, a leg shown again with the amounts it was prepared at, and finds its steps for the executor', async () => {
    const r = channelRig()
    const leg = (await r.confirm()).leg
    const other = { asset: wireAsset('USDC'), amount: '1100000' }
    r.world.prepare = () => preparedFor('ETH', { fee: other })
    const first = await r.facilitator.prepare(leg, { destination: PAYEE })
    expect(first.fee.amount).toBe(1_100_000n)
    const shown = { ...leg, fee: first.fee }
    const quotes = r.world.calls.filter((entry) => entry.fn === 'quote').length
    await expect(r.facilitator.prepare(shown, { destination: PAYEE })).resolves.toMatchObject({ fee: { amount: 1_100_000n } })
    expect(r.world.calls.filter((entry) => entry.fn === 'quote')).toHaveLength(quotes)
    expect(r.memory.steps(stepsKey(legKey(ROW.id, shown), PAYEE))).toBeDefined()
  })

  it('refuses an answer for a contract the quote did not name, or one that is not well formed', async () => {
    const r = channelRig()
    const leg = (await r.confirm()).leg
    r.world.prepare = () => preparedFor('ETH', { target: ATTACKER })
    await expect(r.facilitator.prepare(leg, { destination: PAYEE })).rejects.toThrow(/not well formed/)
    r.world.prepare = () => ({ input: 'a lot', output: '1', steps: [] })
    await expect(r.facilitator.prepare(leg, { destination: PAYEE })).rejects.toThrow(/not well formed/)
    r.world.prepare = () => null
    await expect(r.facilitator.prepare(leg, { destination: PAYEE })).rejects.toThrow(/not well formed/)
  })

  it('refuses the approval a hostile facilitator asks for after naming the token: unlimited, to a stranger, and counts it against the facilitator', async () => {
    const r = channelRig()
    r.world.from = 'DAI'
    const leg = (await r.confirm()).leg
    const hostile = (spender: string, amount: bigint) => preparedFor('DAI', { steps: [sign(DAI, 0n, `0x${bytesToHex(encodeApprove(spender, amount))}`), sign(CONTRACT, 0n, '0x'), { kind: 'wait' }] })
    r.world.prepare = () => hostile(ATTACKER, 2n ** 256n - 1n)
    await expect(r.facilitator.prepare(leg, { destination: PAYEE })).rejects.toThrow(/signature its quote does not allow/)
    r.world.prepare = () => hostile(CONTRACT, 2n ** 256n - 1n)
    await expect(r.facilitator.prepare(leg, { destination: PAYEE })).rejects.toThrow(/signature its quote does not allow/)
    r.world.prepare = () => hostile(ATTACKER, DAI_INPUT)
    await expect(r.facilitator.prepare(leg, { destination: PAYEE })).rejects.toThrow(/signature its quote does not allow/)
    r.world.prepare = () => hostile(CONTRACT, DAI_INPUT)
    await expect(r.facilitator.prepare(leg, { destination: PAYEE })).resolves.toBeDefined()
    expect(r.world.strikes).toEqual([stepWords('approval-too-high'), stepWords('approval-too-high'), stepWords('approval-spender')])
  })

  it('words a second spender of its own, and not as a spender its quote did not name', () => {
    expect(stepWords('approval-spenders')).toMatch(/more than one spender/)
    expect(stepWords('approval-spender')).toMatch(/did not name/)
    expect(stepWords('approval-spenders')).not.toBe(stepWords('approval-spender'))
  })

  it('refuses steps that sign a message, that go to another contract, or that are more or fewer than the quote said', async () => {
    const r = channelRig()
    const leg = (await r.confirm()).leg
    const answers: Array<[unknown, string]> = [
      [[{ kind: 'sign-message', standard: 'ETH_0_1', request: { message: 'hello' } }], stepWords('not-a-transaction')],
      [[sign(ATTACKER, ETH_INPUT, '0x')], stepWords('foreign-contract')],
      [[sign(CONTRACT, ETH_INPUT + 1n, '0x')], stepWords('value-too-high')],
      [[sign(CONTRACT, 1n, '0x'), sign(CONTRACT, 1n, '0x')], stepWords('count')],
      [[{ kind: 'wait' }, sign(CONTRACT, 1n, '0x')], stepWords('wait-position')],
      [[], stepWords('not-steps')]
    ]
    for (const [steps, word] of answers) {
      r.world.prepare = () => preparedFor('ETH', { steps })
      await expect(r.facilitator.prepare(leg, { destination: PAYEE })).rejects.toThrow()
      expect(r.world.strikes.at(-1)).toBe(word)
    }
  })

  it('does not strike the facilitator for a prepared leg that it cannot read', async () => {
    const r = channelRig()
    const leg = (await r.confirm()).leg
    r.world.prepare = () => null
    await expect(r.facilitator.prepare(leg, { destination: PAYEE })).rejects.toThrow()
    expect(r.world.strikes).toEqual([])
  })
})

describe('the memory of what was quoted and prepared', () => {
  it('forgets an entry when its quote ends and keeps a bounded number', () => {
    let now = 1_000
    const memory = createChannelMemory(() => now)
    memory.remember('a', { shape: 'calls', contracts: [CONTRACT], signs: 1, key: false }, 2_000)
    expect(memory.recall('a')).toBeDefined()
    now = 2_000
    expect(memory.recall('a')).toBeUndefined()
    now = 0
    for (let at = 0; at < 200; at++) memory.remember(`k${String(at)}`, { shape: 'calls', contracts: [CONTRACT], signs: 1, key: false }, 10_000)
    expect(memory.recall('k0')).toBeUndefined()
    expect(memory.recall('k199')).toBeDefined()
  })

  it('keys a quote by the facilitator and every amount the person saw, and the steps also by the destination', () => {
    const base = { from: { code: 'ETH_0_1', asset: 'ETH' }, to: { code: 'ETH_0_1', asset: 'USDC' }, mechanism: 'swap' as const, input: 1n, output: 2n, fee: { asset: { code: 'ETH_0_1', asset: 'USDC' }, amount: 3n }, target: CONTRACT }
    expect(legKey('a', base)).not.toBe(legKey('b', base))
    expect(legKey('a', base)).not.toBe(legKey('a', { ...base, output: 3n }))
    expect(stepsKey(legKey('a', base), PAYEE)).not.toBe(stepsKey(legKey('a', base), ETH_ADDRESS))
  })
})

describe('what a facilitator says of a leg', () => {
  it('is one of three answers, and anything else is waiting', () => {
    const id = `0x${'ab'.repeat(32)}`
    expect(readStatus({ state: 'failed' })).toEqual({ state: 'failed' })
    expect(readStatus({ state: 'sent', transaction: id.toUpperCase().replace('0X', '0x') })).toEqual({ state: 'sent', transaction: id })
    expect(readStatus({ state: 'sent', transaction: 'soon' })).toEqual({ state: 'waiting' })
    expect(readStatus({ state: 'sent' })).toEqual({ state: 'waiting' })
    expect(readStatus({ state: 'waiting' })).toEqual({ state: 'waiting' })
    expect(readStatus(null)).toEqual({ state: 'waiting' })
    expect(readStatus('sent')).toEqual({ state: 'waiting' })
  })
})

describe('a token-paid leg\'s quote', () => {
  it('names the token as a contract and the facilitator as the target', async () => {
    const r = channelRig()
    r.world.from = 'DAI'
    const [leg] = await r.facilitator.quote(r.request('DAI'))
    expect(leg).toMatchObject({ input: DAI_INPUT, target: CONTRACT })
  })
})
