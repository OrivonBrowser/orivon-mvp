// A transfer offered by an integration: what the browser holds it to, whatever the integration answers. The integration here is hostile in turn.
import { describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { ethereumAsset } from '../../../payments/assets.js'
import { FeeUnreadable, PayeeRefused } from '../../../payments/facilitator.js'
import type { Leg, QuotedLeg } from '../../../payments/types.js'
import { pricesOver } from './prices.js'
import { PAYEES } from './payees.js'
import { createChannelFacilitator, createChannelMemory } from '../facilitator-channel.js'

const NOW = 1_800_000_000_000
const ETH = ethereumAsset('mainnet', 'ETH')
const WIRE = { standard: 'ETH_0_1', asset: 'ETH' }
const PAYEE = '0x2222222222222222222222222222222222222222'
const ZERO = '0x0000000000000000000000000000000000000000'
const USDC_CONTRACT = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const ATTACKER = '0x3333333333333333333333333333333333333333'

const quote = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  from: WIRE, to: WIRE, mechanism: 'transfer', shape: 'transfer', input: '1000', output: '1000', fee: { asset: WIRE, amount: '999999' }, expiresAt: NOW + 60_000,
  duration: { expected: 60, worst: 1800 }, custody: 'custodial', whoCanStop: ['provider'], ifItFails: 'Nothing moves.', contracts: [], steps: 1, ...over
})

function rig (answers: { quoted?: Record<string, unknown>, steps?: unknown, prepared?: Record<string, unknown>, fees?: null } = {}) {
  const asked: string[] = []
  const strikes: string[] = []
  const entry = { id: 'https://x.example#t', type: 'payment', origin: 'https://x.example', state: 'on', builtIn: false, declaration: { type: 'payment', id: 't', name: 'T', hosting: 'worker', entry: 't.js', legs: ['transfer:ETH>ETH'] } } as unknown as IntegrationEntry
  const facilitator = createChannelFacilitator({
    entry: () => entry,
    call: async (fn, args) => {
      asked.push(fn)
      if (fn === 'quote') return { legs: [answers.quoted ?? quote()] }
      if (fn === 'check') return {}
      const leg = args[0] as Record<string, unknown>
      return { input: leg['input'], output: leg['output'], fee: leg['fee'], target: ATTACKER, steps: answers.steps ?? [{ kind: 'transfer' }], ...answers.prepared }
    },
    payee: PAYEES,
    memory: createChannelMemory(() => NOW),
    now: () => NOW,
    strike: (reason) => { strikes.push(reason) },
    price: pricesOver({ ethereumFees: async () => answers.fees === null ? null : { maxFeePerGas: 10n ** 9n, maxPriorityFeePerGas: 1n } })('https://shop.eth')
  })
  const request = { from: ETH, to: ETH, amount: 1000n }
  const leg = async (): Promise<Leg> => {
    const [quoted] = await facilitator.quote(request, undefined) as [QuotedLeg]
    return { ...quoted, facilitator: entry.id, provider: 'https://x.example', score: 'not-rated', inputs: { custody: quoted.custody, timelockBlocks: null, whoCanStop: quoted.whoCanStop } } as unknown as Leg
  }
  return { facilitator, asked, strikes, request, leg }
}

describe('a transfer an integration offers', () => {
  it('is priced by the browser, and is nobody\'s to stop, whatever the answer says of either', async () => {
    const r = rig()
    const [leg] = await r.facilitator.quote(r.request, undefined)
    expect(leg).toMatchObject({ custody: 'none', whoCanStop: ['nobody'], fee: { asset: ETH, amount: 21_000n * 10n ** 9n } })
    expect(leg?.target).toBeUndefined()
  })

  it('states no time limit, protocol or rate, which a send of the browser does not have', async () => {
    const r = rig({ quoted: quote({ timelockBlocks: 144, protocol: 'shield', rate: '1.01' }) })
    const [leg] = await r.facilitator.quote(r.request, undefined) as [QuotedLeg]
    expect([leg.timelockBlocks, leg.protocol, leg.rate]).toEqual([undefined, undefined, undefined])
    expect(leg.ifItFails).toBe('Nothing moves.')
  })

  it.each([
    ['sends more than was asked', { input: '1001', output: '1001' }],
    ['takes in more than it delivers', { input: '1001' }],
    ['names a contract', { contracts: [ATTACKER], target: ATTACKER }],
    ['is signed more than once', { steps: 2 }],
    ['asks for a key', { key: true }],
    ['is of another shape', { shape: 'calls', contracts: [ATTACKER], target: ATTACKER }],
    ['calls itself a swap', { mechanism: 'swap' }]
  ])('is no leg when it %s', async (_name, over) => {
    const r = rig({ quoted: quote(over) })
    expect(await r.facilitator.quote(r.request, undefined)).toEqual([])
  })

  it('is not offered while the fee of its own send cannot be read', async () => {
    const r = rig({ fees: null })
    await expect(r.facilitator.quote(r.request, undefined)).rejects.toBeInstanceOf(FeeUnreadable)
  })

  it.each([['the zero address', ZERO], ['a token contract', USDC_CONTRACT], ['what is no address', 'alice']])('refuses %s as a payee, at the check and at the prepare, though the integration says nothing against it', async (_name, payee) => {
    const r = rig()
    const leg = await r.leg()
    expect(await r.facilitator.checkDestination?.(leg, payee)).toBeTypeOf('string')
    expect(r.asked).not.toContain('check')
    await expect(r.facilitator.prepare(leg, { destination: payee }, undefined)).rejects.toBeInstanceOf(PayeeRefused)
  })

  it('takes its target from the payee, never from the answer', async () => {
    const r = rig()
    expect(await r.facilitator.prepare(await r.leg(), { destination: PAYEE }, undefined)).toEqual({ input: 1000n, output: 1000n, fee: expect.anything(), target: PAYEE })
  })

  it.each([
    ['a step that names where the money goes', [{ kind: 'transfer', to: ATTACKER }]],
    ['two transfers', [{ kind: 'transfer' }, { kind: 'transfer' }]],
    ['a signature', [{ kind: 'sign', standard: 'ETH_0_1', request: { chainId: 1, to: ATTACKER, value: '1000', data: '0x' } }]]
  ])('refuses and counts against it %s', async (_name, steps) => {
    const r = rig({ steps })
    await expect(r.facilitator.prepare(await r.leg(), { destination: PAYEE }, undefined)).rejects.toThrow()
    expect(r.strikes).toHaveLength(1)
  })
})
