import { afterEach, describe, expect, it } from 'vitest'
import { createUseCapability } from '../../../broker/capabilities/use.js'
import { CodeGrantLedger } from '../../../broker/grants/code-grant-ledger.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { installDevCodeGrantHook } from '../dev-code-grant.js'
import type { Broker } from '../../../broker/broker-contracts.js'
import type { CodeGrantPlan } from '../../../broker/use-contracts.js'

const ORIGIN = 'http://127.0.0.1:41000'

/** The call each fake `use` method saw, so a test reads what the hook asked the broker to do. */
function recordingBroker (held: ReadonlyArray<{ code: string, group: string }> = []): { broker: Pick<Broker, 'use'>, calls: unknown[][] } {
  const calls: unknown[][] = []
  const plan = { origin: ORIGIN, codes: [], unasked: true } satisfies CodeGrantPlan
  const use = {
    plan: (...args: unknown[]) => { calls.push(['plan', ...args]); return plan },
    grant: (...args: unknown[]) => { calls.push(['grant', ...args]) },
    granted: () => held.map((row) => ({ ...row, principal: ORIGIN, grantedAt: 0, duration: 'remembered', askedAtInstall: false }))
  }
  return { broker: { use } as unknown as Pick<Broker, 'use'>, calls }
}

afterEach(() => {
  globalThis.__orivonDevGrantCode = undefined
})

describe('installDevCodeGrantHook', () => {
  it('installs the hook on globalThis and nowhere else', () => {
    expect(globalThis.__orivonDevGrantCode).toBeUndefined()
    installDevCodeGrantHook(recordingBroker().broker)
    expect(globalThis.__orivonDevGrantCode).toBeTypeOf('function')
  })

  it('plans the code narrowed to the groups, then grants those groups as remembered, on the broker passed in', () => {
    const { broker, calls } = recordingBroker([{ code: 'BTC_NET_0_1', group: 'read' }, { code: 'ETH_NET_0_1', group: 'read' }])
    installDevCodeGrantHook(broker)

    const held = globalThis.__orivonDevGrantCode?.(ORIGIN, 'BTC_NET_0_1', ['read'])

    expect(calls.map((call) => call[0])).toEqual(['plan', 'grant'])
    expect(calls[0]).toEqual(['plan', ORIGIN, ['BTC_NET_0_1'], ['read']])
    expect(calls[1]?.slice(1, 2)).toEqual([ORIGIN])
    expect(calls[1]?.[3]).toEqual({ decision: 'remembered', groups: [{ code: 'BTC_NET_0_1', groups: ['read'] }] })
    expect(held).toEqual(['read'])
  })
})

describe('a budget set for a metered group', () => {
  it('rides on the group of the answer, and an answer without one carries none', () => {
    const { broker, calls } = recordingBroker([{ code: 'METER_0_1', group: 'spend' }])
    installDevCodeGrantHook(broker)

    globalThis.__orivonDevGrantCode?.(ORIGIN, 'METER_0_1', ['spend'], { spend: 120 })
    globalThis.__orivonDevGrantCode?.(ORIGIN, 'METER_0_1', ['spend'])

    expect(calls[1]?.[3]).toEqual({ decision: 'remembered', groups: [{ code: 'METER_0_1', groups: ['spend'], budgets: { spend: 120 } }] })
    expect(calls[3]?.[3]).toEqual({ decision: 'remembered', groups: [{ code: 'METER_0_1', groups: ['spend'] }] })
    expect(Object.keys((calls[3]?.[3] as { groups: object[] }).groups[0] ?? {})).not.toContain('budgets')
  })
})

describe('against the real broker and the official modules', () => {
  const real = (): Pick<Broker, 'use'> => ({
    use: createUseCapability({ ledger: new CodeGrantLedger({ now: () => 0 }), standards: createStandardRegistry(OFFICIAL_MODULES), now: () => 0, canonical: (origin) => origin })
  })

  it('leaves the site holding exactly the groups asked, and nothing for a code no module defines', () => {
    const broker = real()
    installDevCodeGrantHook(broker)
    expect(globalThis.__orivonDevGrantCode?.(ORIGIN, 'BTC_NET_0_1', ['read'])).toEqual(['read'])
    expect(broker.use.hasGrantsSync(ORIGIN)).toBe(true)
    expect(globalThis.__orivonDevGrantCode?.(ORIGIN, 'NO_SUCH_0_1', ['read'])).toEqual([])
    expect(broker.use.granted(ORIGIN).map((row) => `${row.code}/${row.group}`)).toEqual(['BTC_NET_0_1/read'])
  })

  it('grants nothing for an empty group list or a group the code does not have', () => {
    const broker = real()
    installDevCodeGrantHook(broker)
    expect(globalThis.__orivonDevGrantCode?.(ORIGIN, 'BTC_NET_0_1', [])).toEqual([])
    expect(globalThis.__orivonDevGrantCode?.(ORIGIN, 'BTC_NET_0_1', ['no-such-group'])).toEqual([])
    expect(broker.use.hasGrantsSync(ORIGIN)).toBe(false)
  })
})
