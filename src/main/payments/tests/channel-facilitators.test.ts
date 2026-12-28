import { describe, expect, it } from 'vitest'
import { PAYMENTS_PRINCIPAL } from '../../../broker/policy/principal.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { createChannelFacilitators, startingAssets } from '../channel-facilitators.js'
import { ROW } from '../executors/tests/channel-rig.js'

const NOW = 1_800_000_000_000

function made (entries: readonly IntegrationEntry[] = [ROW], provable = true) {
  const calls: Array<{ principal: string, code: string, fn: string, args: readonly unknown[], options: Record<string, unknown> }> = []
  const strikes: Array<[string, string]> = []
  const channel = createChannelFacilitators({
    entries: () => entries,
    callInternal: () => async (principal, code, fn, args, options) => { calls.push({ principal, code, fn, args, options: { ...options } }); return { legs: [] } },
    strike: (principal, reason) => { strikes.push([principal, reason]) },
    now: () => NOW,
    receiptsProvable: () => provable
  })
  return { channel, calls, strikes }
}

describe('the installed payment integrations', () => {
  it('lists the coins and tokens a row can start a route from, once each, with their decimals', () => {
    expect(startingAssets(ROW)).toEqual([{ asset: { code: 'ETH_0_1', asset: 'ETH' }, decimals: 18 }, { asset: { code: 'ETH_0_1', asset: 'DAI' }, decimals: 18 }])
    expect(startingAssets({ ...ROW, declaration: { id: 'x', name: 'X', type: 'payment', legs: ['swap:ETH>USDC', 'bridge:ETH>DAI'] } }).map((entry) => entry.asset.asset)).toEqual(['ETH'])
    expect(startingAssets({ ...ROW, declaration: { id: 'x', name: 'X', type: 'payment', legs: ['lightning:BTC>LN'] } }).map((entry) => entry.asset)).toEqual([{ code: 'BTC_0_1', asset: 'BTC' }, { code: 'LN_0_1', asset: 'BTC' }])
  })

  it('asks the integration behind a row as the payments principal, on behalf of the paying site, and says nothing more', async () => {
    const { channel, calls } = made()
    const facilitator = channel.create(ROW, 'https://shop.eth')
    expect(facilitator?.id).toBe(ROW.id)
    await facilitator?.quote({ from: { code: 'ETH_0_1', asset: 'ETH' }, to: { code: 'ETH_0_1', asset: 'USDC' }, amount: 5n })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ principal: PAYMENTS_PRINCIPAL, code: 'FACILITATOR_0_2', fn: 'quote', options: { provider: ROW.principal, onBehalfOf: 'https://shop.eth' } })
  })

  it('makes no facilitator of a row whose routes cannot be read or that has no principal', () => {
    const { channel } = made()
    expect(channel.create({ ...ROW, declaration: { id: 'x', name: 'X', type: 'payment', legs: ['swap:BTC>XMR'] } }, 'https://shop.eth')).toBeUndefined()
    expect(channel.create({ ...ROW, declaration: { id: 'x', name: 'X', type: 'payment', legs: [] } }, 'https://shop.eth')).toBeUndefined()
    const { principal: _principal, ...unnamed } = ROW
    expect(channel.create(unnamed, 'https://shop.eth')).toBeUndefined()
  })

  it('offers no route while the browser cannot check a receipt, as the built-in swaps are not offered', () => {
    const { channel } = made([ROW], false)
    expect(channel.create(ROW, 'https://shop.eth')).toBeUndefined()
    expect(channel.assets(ROW)).toEqual([])
    expect(made().channel.assets(ROW).length).toBeGreaterThan(0)
  })

  it('knows its rows by id, whatever their state, and nothing else', () => {
    const { channel } = made([{ ...ROW, state: 'off' }])
    expect(channel.isInstalled(ROW.id)).toBe(true)
    expect(channel.isInstalled('builtin:direct-transfer')).toBe(false)
  })

  it('asks for the status of a transaction of an installed row only', async () => {
    const { channel, calls } = made()
    await channel.statusOf(ROW.id, 'https://shop.eth', `0x${'ab'.repeat(32)}`, new AbortController().signal)
    expect(calls[0]).toMatchObject({ fn: 'status', args: [`0x${'ab'.repeat(32)}`], options: { provider: ROW.principal, onBehalfOf: 'https://shop.eth' } })
    await expect(channel.statusOf('https://gone.eth#x', 'https://shop.eth', 'tx', new AbortController().signal)).rejects.toThrow(/not installed/)
  })
})
