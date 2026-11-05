import { describe, expect, it } from 'vitest'
import { composeRoutes } from '../../../payments/compose.js'
import { ASK, ETH, hold, USDC } from '../../../payments/tests/fixtures.js'
import { startingAssets } from '../channel-facilitators.js'
import { createFacilitatorRegistry } from '../facilitator-registry.js'
import { channelRig, ROW } from '../executors/tests/channel-rig.js'

// What the planner makes of an installed facilitator, from the registry's row to a route on the sheet.
describe('an installed payment integration, planned over like any other facilitator', () => {
  const supported = [...startingAssets(ROW), { asset: USDC, decimals: 6 }]

  it('is asked for the pair and the amount, and its answer becomes a route of its own', async () => {
    const rig = channelRig()
    const registry = createFacilitatorRegistry({ entries: () => [ROW], sources: [], installed: { create: () => rig.facilitator, assets: startingAssets }, privateSession: false })
    const quoters = registry.active('https://shop.eth')
    expect(quoters.map((quoter) => quoter.id)).toEqual([ROW.id])
    const result = await composeRoutes({ ask: ASK, holdings: [hold(ETH, 10n ** 18n)], quoters, supported: [...registry.supportedAssets(), supported[supported.length - 1]!], now: rig.world.now })
    expect(rig.world.calls.every((call) => call.fn === 'quote')).toBe(true)
    expect(result.dropped).toMatchObject({ malformed: 0, 'wrong-pair': 0, 'bad-value': 0, 'quoter-failed': 0 })
    expect(result.routes.map((route) => route.legs.map((leg) => leg.facilitator))).toContainEqual([ROW.id])
  })
})
