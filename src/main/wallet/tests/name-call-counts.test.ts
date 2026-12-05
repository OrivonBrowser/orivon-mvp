import { beforeEach, describe, expect, it } from 'vitest'
import { nameChangeReading, nameJudgementReading, resetNameCalls } from '../../diagnostics/name-change-hook.js'
import { REGISTRY } from '../../integrations/tests/name-call-world.js'
import { claimData, HELD_BY, setTextData, worldOf } from './name-call-sheet-support.js'
import type { WorldOptions } from './name-call-sheet-support.js'
import { nextSheet } from './wallet-fixture.js'

beforeEach(resetNameCalls)

/** Asks the wallet to sign `data` to the registry and says Not now: the reading of the call is what the report counts, whatever the person answers. */
async function asked (data: Uint8Array, over: WorldOptions = {}): Promise<void> {
  const { fixture } = await worldOf(over)
  fixture.auto.answer = 'reject'
  const tab = fixture.newTab(1)
  await fixture.call('ETH_0_1', 'signTransaction', [{ to: REGISTRY, data }], { tab }).catch(() => undefined)
  await nextSheet(fixture)
}

describe('what a report counts of the declared name calls the wallet read', () => {
  it('counts a call the sheet words as read, how the answer to its read stands, and what the integration said of the name\'s other records for a call that sets one', async () => {
    await asked(claimData('alice'), { holder: HELD_BY })
    expect(nameChangeReading()).toEqual({ read: 1, changed: 0, unread: 0, dormant: 0, 'not-read': 0 })
    expect(nameJudgementReading().now).toEqual({ proven: 1, unproven: 0, unread: 0, none: 0 })
    expect(nameJudgementReading().records).toEqual({ inherited: 0, set: 0, unknown: 0 })
    await asked(setTextData('alice', 'url', 'https://alice.example'))
    expect(nameChangeReading().read).toBe(2)
    expect(Object.values(nameJudgementReading().records).reduce((all, count) => all + count, 0)).toBe(1)
  })

  it('counts a call no provider confirms as dormant, and says why in the group of the calls not read', async () => {
    await asked(claimData('alice'), { providers: () => [] })
    expect(nameChangeReading()).toEqual({ read: 0, changed: 0, unread: 0, dormant: 1, 'not-read': 0 })
    expect(nameJudgementReading().unread.unconfirmed).toBe(1)
    expect(nameJudgementReading().now).toEqual({ proven: 0, unproven: 0, unread: 0, none: 0 })
  })

  it('counts a call whose code the node could not be asked about as unread', async () => {
    await asked(claimData('alice'), { refusing: true })
    expect(nameChangeReading()).toEqual({ read: 0, changed: 0, unread: 1, dormant: 0, 'not-read': 0 })
    expect(nameJudgementReading().unread['code-unread']).toBe(1)
  })

  it('counts a report that is never a name, an address or a contract', async () => {
    await asked(claimData('alice'), { holder: HELD_BY })
    expect(JSON.stringify([nameChangeReading(), nameJudgementReading()])).not.toMatch(/alice|0x|demo/i)
  })
})

describe('what the sign flow tells of a declared name call', () => {
  it('tells the names a call carries only once the person confirmed it and the Account signed it, never for a call the person declined', async () => {
    const { fixture } = await worldOf()
    const told: (readonly string[])[] = []
    ;(fixture.flow as { nameChanged?: (names: readonly string[], landing: unknown) => void }).nameChanged = (names) => { told.push(names) }
    const sign = async (answer: 'confirm' | 'reject'): Promise<unknown> => {
      fixture.auto.answer = answer
      return await fixture.call('ETH_0_1', 'signTransaction', [{ to: REGISTRY, data: claimData('alice') }], { tab: fixture.newTab(1) }).catch((error: unknown) => error)
    }
    await sign('reject')
    expect(told).toEqual([])
    const answer = await sign('confirm')
    expect(answer).not.toBeInstanceOf(Error)
    // The chain that asked carries no name: the name the call spells is the one told.
    expect(told).toEqual([['alice.demo']])
  })
})
