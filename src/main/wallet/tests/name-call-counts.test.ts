// The counts a problem report states of declared calls: what the wallet told the installed Crypto and what came of it, and no name, address or site among them.
import { beforeEach, describe, expect, it } from 'vitest'
import { declaredCallReading, resetDeclaredCalls } from '../../diagnostics/declared-call-hook.js'
import { claimData, REGISTRY } from '../../../packages/wallet/eth/told/tests/world.js'
import { toldWorld } from './told-world-support.js'

beforeEach(resetDeclaredCalls)

describe('the counts of declared calls', () => {
  it('counts a declared call told to the Crypto and read with its name, and keeps no name, address or site', async () => {
    const { fixture } = await toldWorld()
    fixture.auto.answer = 'confirm'
    await fixture.call('ETH_0_1', 'signTransaction', [{ to: REGISTRY, data: claimData('alice') }], { tab: fixture.newTab(1), names: ['alice.demo'] })
    expect(declaredCallReading()).toEqual({ told: 1, named: 1, unnamed: 0, refused: 0 })
    expect(JSON.stringify(declaredCallReading())).not.toMatch(/alice|0x|demo/)
  })
})
