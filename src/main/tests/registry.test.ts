import { describe, expect, it, vi } from 'vitest'
import {
  createSubsystemContext, criticalFailureMessage, publishBroker, publishInstallApp, publishAskCodeGrant, publishIntegrationHealth, publishIntegrations, publishLoader, publishRequestGrant, runAfterReady, runAfterWindow, runBeforeQuit, runBeforeReady,
  type Subsystem
} from '../registry.js'
import type { App } from 'electron'
import type { BuiltinHealth } from '../integrations/builtin-health.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import type { Broker } from '../../broker/broker-contracts.js'
import type { Loader, LoadResult } from '../../loader/index.js'
import type { CapabilityRequest } from '../../contracts/index.js'

// SubsystemContext's App and Broker fields are both type-only imports,
// erased by verbatimModuleSyntax, so plain objects stand in for both below.
// What this file actually proves: ctx survives being written by an earlier
// subsystem and read by a later one in the same run.
const fakeApp = {} as unknown as App
const ctx = createSubsystemContext(fakeApp)
const fakeBroker = { marker: 'the-one-broker' } as unknown as Broker
const fakeLoader = { marker: 'the-one-loader' } as unknown as Loader
const fakeRequestGrant = async (_origin: string, _request: CapabilityRequest): Promise<boolean> => true
const fakeInstallApp = async (_hintingOrigin: string, _hintedUrl: string): Promise<LoadResult> => ({ outcome: 'rejected', reason: 'unused' })

describe('runBeforeReady', () => {
  it('runs every beforeReady in list order', () => {
    const order: string[] = []
    const make = (name: string): Subsystem => ({ name, beforeReady: () => { order.push(name) } })
    runBeforeReady([make('a'), make('b'), make('c')])
    expect(order).toEqual(['a', 'b', 'c'])
  })

  it('skips a subsystem that declares no beforeReady', () => {
    expect(runBeforeReady([{ name: 'passive' }])).toEqual([])
  })

  it('returns no failures for an empty list', () => {
    expect(runBeforeReady([])).toEqual([])
  })

  it('reports a throwing subsystem instead of propagating, tagged non-critical by default', () => {
    const boom = new Error('scheme registration failed')
    const failures = runBeforeReady([{ name: 'broken', beforeReady: () => { throw boom } }])
    expect(failures).toEqual([{ name: 'broken', phase: 'beforeReady', error: boom, critical: false }])
  })

  it("carries a critical subsystem's own critical: true into the failure record", () => {
    const boom = new Error('scheme registration failed')
    const failures = runBeforeReady([{ name: 'broken', critical: true, beforeReady: () => { throw boom } }])
    expect(failures).toEqual([{ name: 'broken', phase: 'beforeReady', error: boom, critical: true }])
  })

  // A subsystem that fails to start may be a capability enforcing nothing.
  // One broken subsystem must not silently prevent the rest from registering.
  it('still runs later subsystems after one throws', () => {
    const after = vi.fn()
    runBeforeReady([
      { name: 'broken', beforeReady: () => { throw new Error('x') } },
      { name: 'later', beforeReady: after }
    ])
    expect(after).toHaveBeenCalledOnce()
  })
})

describe('hook timing', () => {
  it('tells how long each hook took, in the order they ran, and skips a subsystem with no such hook', async () => {
    const timed: Array<[string, string, number]> = []
    const onTimed = (name: string, phase: string, ms: number): void => { timed.push([name, phase, ms]) }
    runBeforeReady([{ name: 'a', beforeReady: () => {} }, { name: 'passive' }, { name: 'b', beforeReady: () => {} }], onTimed)
    await runAfterReady([{ name: 'slow', afterReady: async () => { await new Promise((resolve) => setTimeout(resolve, 30)) } }, { name: 'a', beforeReady: () => {} }], ctx, onTimed)
    expect(timed.map(([name, phase]) => `${phase}:${name}`)).toEqual(['beforeReady:a', 'beforeReady:b', 'afterReady:slow'])
    expect(timed.every(([, , ms]) => Number.isFinite(ms) && ms >= 0)).toBe(true)
    expect(timed[2]?.[2]).toBeGreaterThanOrEqual(25)
  })

  it('times a hook that throws as well, and still reports its failure', async () => {
    const timed: string[] = []
    const failures = runBeforeReady([{ name: 'broken', beforeReady: () => { throw new Error('x') } }], (name) => { timed.push(name) })
    const later = await runAfterReady([{ name: 'late', afterReady: () => { throw new Error('y') } }], ctx, (name) => { timed.push(name) })
    expect(timed).toEqual(['broken', 'late'])
    expect(failures.map(({ name }) => name)).toEqual(['broken'])
    expect(later.map(({ name }) => name)).toEqual(['late'])
  })
})

describe('runAfterWindow', () => {
  it('awaits each subsystem in list order, not concurrently', async () => {
    const order: string[] = []
    const slow: Subsystem = {
      name: 'slow',
      afterWindow: async () => {
        await new Promise((resolve) => setTimeout(resolve, 10))
        order.push('slow')
      }
    }
    const fast: Subsystem = { name: 'fast', afterWindow: () => { order.push('fast') } }
    await runAfterWindow([slow, fast], ctx)
    expect(order).toEqual(['slow', 'fast'])
  })

  it('passes the context through and skips a subsystem that declares no afterWindow', async () => {
    const seen = vi.fn()
    const afterReady = vi.fn()
    expect(await runAfterWindow([{ name: 'a', afterWindow: seen }, { name: 'passive' }, { name: 'ready-only', afterReady }], ctx)).toEqual([])
    expect(seen).toHaveBeenCalledWith(ctx)
    expect(afterReady).not.toHaveBeenCalled()
  })

  it('does not run a subsystem\'s afterWindow from runAfterReady', async () => {
    const afterWindow = vi.fn()
    await runAfterReady([{ name: 'a', afterWindow }], ctx)
    expect(afterWindow).not.toHaveBeenCalled()
  })

  it('returns no failures for an empty list', async () => {
    expect(await runAfterWindow([], ctx)).toEqual([])
  })

  it('reports a rejection or a synchronous throw as an afterWindow failure, non-critical by default, and still runs the later ones', async () => {
    const boom = new Error('first read failed')
    const sync = new Error('sync throw')
    const after = vi.fn()
    const failures = await runAfterWindow([
      { name: 'rejecting', afterWindow: async () => { throw boom } },
      { name: 'throwing', afterWindow: () => { throw sync } },
      { name: 'later', afterWindow: after }
    ], ctx)
    expect(failures).toEqual([
      { name: 'rejecting', phase: 'afterWindow', error: boom, critical: false },
      { name: 'throwing', phase: 'afterWindow', error: sync, critical: false }
    ])
    expect(after).toHaveBeenCalledOnce()
  })

  it("carries a critical subsystem's own critical: true into the failure record", async () => {
    const boom = new Error('first read failed')
    const failures = await runAfterWindow([{ name: 'route', critical: true, afterWindow: async () => { throw boom } }], ctx)
    expect(failures).toEqual([{ name: 'route', phase: 'afterWindow', error: boom, critical: true }])
  })

  it('tells how long each hook took, whether it returned or threw', async () => {
    const timed: Array<[string, string, number]> = []
    await runAfterWindow([
      { name: 'slow', afterWindow: async () => { await new Promise((resolve) => setTimeout(resolve, 30)) } },
      { name: 'broken', afterWindow: () => { throw new Error('x') } },
      { name: 'passive' }
    ], ctx, (name, phase, ms) => { timed.push([name, phase, ms]) })
    expect(timed.map(([name, phase]) => `${phase}:${name}`)).toEqual(['afterWindow:slow', 'afterWindow:broken'])
    expect(timed[0]?.[2]).toBeGreaterThanOrEqual(25)
    expect(timed.every(([, , ms]) => Number.isFinite(ms) && ms >= 0)).toBe(true)
  })

  it('lets a critical afterWindow failure reach criticalFailureMessage with its phase', async () => {
    const failures = await runAfterWindow([{ name: 'route', critical: true, afterWindow: async () => { throw new Error('mirror') } }], ctx)
    expect(criticalFailureMessage(failures)).toContain('route (afterWindow)')
  })
})

describe('runAfterReady', () => {
  it('awaits each subsystem in list order, not concurrently', async () => {
    const order: string[] = []
    const slow: Subsystem = {
      name: 'slow',
      afterReady: async () => {
        await new Promise((resolve) => setTimeout(resolve, 10))
        order.push('slow')
      }
    }
    const fast: Subsystem = { name: 'fast', afterReady: () => { order.push('fast') } }
    await runAfterReady([slow, fast], ctx)
    expect(order).toEqual(['slow', 'fast'])
  })

  it('passes the context through', async () => {
    const seen = vi.fn()
    await runAfterReady([{ name: 'a', afterReady: seen }], ctx)
    expect(seen).toHaveBeenCalledWith(ctx)
  })

  it('skips a subsystem that declares no afterReady', async () => {
    expect(await runAfterReady([{ name: 'passive' }], ctx)).toEqual([])
  })

  it('returns no failures for an empty list', async () => {
    expect(await runAfterReady([], ctx)).toEqual([])
  })

  it('reports a rejecting subsystem instead of propagating, tagged non-critical by default', async () => {
    const boom = new Error('broker failed to start')
    const failures = await runAfterReady(
      [{ name: 'broker', afterReady: async () => { throw boom } }],
      ctx
    )
    expect(failures).toEqual([{ name: 'broker', phase: 'afterReady', error: boom, critical: false }])
  })

  it("carries a critical subsystem's own critical: true into a rejection's failure record", async () => {
    const boom = new Error('broker failed to start')
    const failures = await runAfterReady(
      [{ name: 'broker', critical: true, afterReady: async () => { throw boom } }],
      ctx
    )
    expect(failures).toEqual([{ name: 'broker', phase: 'afterReady', error: boom, critical: true }])
  })

  it('reports a synchronously throwing afterReady the same way', async () => {
    const boom = new Error('sync throw')
    const failures = await runAfterReady(
      [{ name: 'broker', afterReady: () => { throw boom } }],
      ctx
    )
    expect(failures).toEqual([{ name: 'broker', phase: 'afterReady', error: boom, critical: false }])
  })

  it('still runs later subsystems after one rejects', async () => {
    const after = vi.fn()
    await runAfterReady([
      { name: 'broken', afterReady: () => { throw new Error('x') } },
      { name: 'later', afterReady: after }
    ], ctx)
    expect(after).toHaveBeenCalledOnce()
  })

  it('collects failures from several subsystems', async () => {
    const failures = await runAfterReady([
      { name: 'a', afterReady: () => { throw new Error('a') } },
      { name: 'ok', afterReady: () => {} },
      { name: 'b', afterReady: () => { throw new Error('b') } }
    ], ctx)
    expect(failures.map((f) => f.name)).toEqual(['a', 'b'])
  })

  // A later subsystem (the app loader, the trust indicator) needs the SAME
  // broker the IPC subsystem built, never a second one -- two brokers means
  // two independent, disagreeing grant ledgers for one running app. Proves
  // ctx survives being written to by an earlier subsystem (through
  // publishBroker -- direct assignment is no longer possible, see
  // 'SubsystemContext.broker encapsulation' below) and read by a later one
  // in the same run, which is the only mechanism that makes that possible.
  it('lets an earlier subsystem publish the broker on ctx for a later one to read', async () => {
    const seenByLater: Array<Broker | undefined> = []
    const withBroker = createSubsystemContext(fakeApp)
    await runAfterReady([
      { name: 'broker', afterReady: (c) => { publishBroker(c, fakeBroker) } },
      { name: 'later', afterReady: (c) => { seenByLater.push(c.broker) } }
    ], withBroker)
    expect(seenByLater).toEqual([fakeBroker])
  })
})

describe('publishBroker', () => {
  it('sets ctx.broker so a later reader sees it', () => {
    const fresh = createSubsystemContext(fakeApp)
    publishBroker(fresh, fakeBroker)
    expect(fresh.broker).toBe(fakeBroker)
  })

  // The failure this guards against is silent, not loud: a second subsystem
  // assigning c.broker directly would type-check and would just overwrite
  // the first broker, reproducing the two-disagreeing-grant-ledgers problem
  // SubsystemContext.broker's own doc comment exists to prevent. Routing the
  // write through here turns that into an immediate throw instead.
  it('throws if a broker was already published, naming the hazard', () => {
    const fresh = createSubsystemContext(fakeApp)
    publishBroker(fresh, fakeBroker)
    const second = { marker: 'a-second-broker' } as unknown as Broker
    expect(() => publishBroker(fresh, second)).toThrow(/grant ledger/)
    // The first publish is not clobbered by the failed second attempt.
    expect(fresh.broker).toBe(fakeBroker)
  })

  it('leaves ctx.broker undefined when nothing ever publishes', () => {
    const fresh = createSubsystemContext(fakeApp)
    expect(fresh.broker).toBeUndefined()
  })
})

// Same guarantee as publishBroker, same reason (A47's own lower-cost path:
// a second sanctioned slot on this same file rather than a new mechanism) --
// two independently-constructed Loaders would mean two disagreeing ideas of
// what is installed for one running app.
describe('publishLoader', () => {
  it('sets ctx.loader so a later reader sees it', () => {
    const fresh = createSubsystemContext(fakeApp)
    publishLoader(fresh, fakeLoader)
    expect(fresh.loader).toBe(fakeLoader)
  })

  it('throws if a loader was already published, naming the hazard', () => {
    const fresh = createSubsystemContext(fakeApp)
    publishLoader(fresh, fakeLoader)
    const second = { marker: 'a-second-loader' } as unknown as Loader
    expect(() => publishLoader(fresh, second)).toThrow(/loader/)
    expect(fresh.loader).toBe(fakeLoader)
  })

  it('leaves ctx.loader undefined when nothing ever publishes', () => {
    const fresh = createSubsystemContext(fakeApp)
    expect(fresh.loader).toBeUndefined()
  })

  it('broker and loader are independent slots -- publishing one never affects the other', () => {
    const fresh = createSubsystemContext(fakeApp)
    publishBroker(fresh, fakeBroker)
    publishLoader(fresh, fakeLoader)
    expect(fresh.broker).toBe(fakeBroker)
    expect(fresh.loader).toBe(fakeLoader)
  })
})

// Same guarantee as publishBroker/publishLoader, same reason: two
// independently-published requestGrant functions could close over two
// different Broker instances, splitting "what was actually granted" the
// same way a second Broker would.
describe('publishRequestGrant', () => {
  it('sets ctx.requestGrant so a later reader sees it', () => {
    const fresh = createSubsystemContext(fakeApp)
    publishRequestGrant(fresh, fakeRequestGrant)
    expect(fresh.requestGrant).toBe(fakeRequestGrant)
  })

  it('throws if a requestGrant function was already published, naming the hazard', () => {
    const fresh = createSubsystemContext(fakeApp)
    publishRequestGrant(fresh, fakeRequestGrant)
    const second = async (): Promise<boolean> => false
    expect(() => publishRequestGrant(fresh, second)).toThrow(/Broker instance/)
    expect(fresh.requestGrant).toBe(fakeRequestGrant)
  })

  it('leaves ctx.requestGrant undefined when nothing ever publishes', () => {
    const fresh = createSubsystemContext(fakeApp)
    expect(fresh.requestGrant).toBeUndefined()
  })

  it('is independent of the broker and loader slots', () => {
    const fresh = createSubsystemContext(fakeApp)
    publishBroker(fresh, fakeBroker)
    publishLoader(fresh, fakeLoader)
    publishRequestGrant(fresh, fakeRequestGrant)
    expect(fresh.broker).toBe(fakeBroker)
    expect(fresh.loader).toBe(fakeLoader)
    expect(fresh.requestGrant).toBe(fakeRequestGrant)
  })
})

describe('publishIntegrations', () => {
  const service = { privateSession: false } as unknown as IntegrationsService

  it('sets ctx.integrations so a later reader sees it, and leaves it undefined when nothing publishes', () => {
    const fresh = createSubsystemContext(fakeApp)
    expect(fresh.integrations).toBeUndefined()
    publishIntegrations(fresh, service)
    expect(fresh.integrations).toBe(service)
  })

  it('throws if a registry was already published, so a change is never made to a second one', () => {
    const fresh = createSubsystemContext(fakeApp)
    publishIntegrations(fresh, service)
    expect(() => publishIntegrations(fresh, { privateSession: true } as unknown as IntegrationsService)).toThrow(/second registry/)
    expect(fresh.integrations).toBe(service)
  })
})

describe('publishIntegrationHealth', () => {
  const health: BuiltinHealth = { healthOf: () => ({ status: 'working' }), listedHealthOf: () => ({ status: 'working' }), serves: () => true, onChange: () => () => {} }

  it('sets ctx.integrationHealth once, and refuses a second', () => {
    const fresh = createSubsystemContext(fakeApp)
    expect(fresh.integrationHealth).toBeUndefined()
    publishIntegrationHealth(fresh, health)
    expect(fresh.integrationHealth).toBe(health)
    expect(() => { publishIntegrationHealth(fresh, { ...health }) }).toThrow(/second one/)
  })
})

describe('publishAskCodeGrant', () => {
  const ask = async (): Promise<never> => { throw new Error('unused') }

  it('sets ctx.askCodeGrant so a later reader sees it, and leaves it undefined when nothing publishes', () => {
    const fresh = createSubsystemContext(fakeApp)
    expect(fresh.askCodeGrant).toBeUndefined()
    publishAskCodeGrant(fresh, ask)
    expect(fresh.askCodeGrant).toBe(ask)
  })

  it('throws if an asker was already published, so a site is never asked twice at once', () => {
    const fresh = createSubsystemContext(fakeApp)
    publishAskCodeGrant(fresh, ask)
    expect(() => publishAskCodeGrant(fresh, async () => { throw new Error('other') })).toThrow(/asked twice/)
    expect(fresh.askCodeGrant).toBe(ask)
  })
})

// Same guarantee, same reason as publishRequestGrant: two independently-
// published installApp functions could close over two different Broker or
// Loader instances -- S4-4's own seam for whoever wires the discovery
// trigger (S4-2) to call.
describe('publishInstallApp', () => {
  it('sets ctx.installApp so a later reader sees it', () => {
    const fresh = createSubsystemContext(fakeApp)
    publishInstallApp(fresh, fakeInstallApp)
    expect(fresh.installApp).toBe(fakeInstallApp)
  })

  it('throws if an installApp function was already published, naming the hazard', () => {
    const fresh = createSubsystemContext(fakeApp)
    publishInstallApp(fresh, fakeInstallApp)
    const second = async (): Promise<LoadResult> => ({ outcome: 'rejected', reason: 'unused' })
    expect(() => publishInstallApp(fresh, second)).toThrow(/installApp/)
    expect(fresh.installApp).toBe(fakeInstallApp)
  })

  it('leaves ctx.installApp undefined when nothing ever publishes', () => {
    const fresh = createSubsystemContext(fakeApp)
    expect(fresh.installApp).toBeUndefined()
  })

  it('is independent of every other slot', () => {
    const fresh = createSubsystemContext(fakeApp)
    publishBroker(fresh, fakeBroker)
    publishLoader(fresh, fakeLoader)
    publishRequestGrant(fresh, fakeRequestGrant)
    publishInstallApp(fresh, fakeInstallApp)
    expect(fresh.broker).toBe(fakeBroker)
    expect(fresh.loader).toBe(fakeLoader)
    expect(fresh.requestGrant).toBe(fakeRequestGrant)
    expect(fresh.installApp).toBe(fakeInstallApp)
  })
})

describe('SubsystemContext.broker encapsulation', () => {
  // The hazard this whole mechanism exists to prevent: some future edit in
  // shim/, trust/ or packages/coin-lib/nostr/ (or a careless change to ipc.ts itself) writes
  // `ctx.broker = someBroker` directly instead of calling publishBroker.
  // `broker` is `readonly` in the type, so ordinary code no longer compiles
  // if it tries -- this test proves the RUNTIME guarantee holds too, for
  // the case a type-level bypass (a cast, an `any`) gets past the compiler.
  // A plain object literal would silently accept the write; what
  // createSubsystemContext returns makes the write itself impossible.
  it('throws a TypeError on direct assignment, even past a type-level bypass', () => {
    const fresh = createSubsystemContext(fakeApp)
    const bypassed = fresh as unknown as { broker: Broker }
    expect(() => { bypassed.broker = fakeBroker }).toThrow(TypeError)
    // The failed assignment did not partially succeed.
    expect(fresh.broker).toBeUndefined()
  })
})

describe('criticalFailureMessage', () => {
  it('returns null when there are no failures', () => {
    expect(criticalFailureMessage([])).toBeNull()
  })

  it('returns null when every failure is non-critical', () => {
    const failures = [
      { name: 'telemetry', phase: 'afterReady' as const, error: new Error('x'), critical: false }
    ]
    expect(criticalFailureMessage(failures)).toBeNull()
  })

  // This is the case FIX 1 exists for: a critical subsystem (the broker)
  // failing must never be something only a console.error line records.
  // criticalFailureMessage is what main/index.ts checks to decide whether
  // it may still open a shell window -- proving it returns non-null here is
  // what proves the failure is no longer silent.
  it('returns a non-null message naming a critical failure', () => {
    const boom = new Error('registerBrokerIpc never ran')
    const failures = [
      { name: 'broker', phase: 'afterReady' as const, error: boom, critical: true }
    ]
    const message = criticalFailureMessage(failures)
    expect(message).not.toBeNull()
    expect(message).toMatch(/broker/)
    expect(message).toMatch(/registerBrokerIpc never ran/)
  })

  it('ignores non-critical failures alongside a critical one, but still reports the critical one', () => {
    const criticalError = new Error('broker down')
    const failures = [
      { name: 'telemetry', phase: 'afterReady' as const, error: new Error('telemetry down'), critical: false },
      { name: 'broker', phase: 'afterReady' as const, error: criticalError, critical: true }
    ]
    const message = criticalFailureMessage(failures)
    expect(message).not.toBeNull()
    expect(message).toMatch(/broker/)
    expect(message).not.toMatch(/telemetry down/)
  })
})

describe('runBeforeQuit', () => {
  it('runs every beforeQuit at once, not one after the other', async () => {
    const order: string[] = []
    const make = (name: string, ms: number): Subsystem => ({
      name,
      beforeQuit: async () => {
        order.push(`${name}-start`)
        await new Promise((resolve) => setTimeout(resolve, ms))
        order.push(`${name}-end`)
      }
    })
    await runBeforeQuit([make('slow', 20), make('fast', 1)])
    expect(order).toEqual(['slow-start', 'fast-start', 'fast-end', 'slow-end'])
  })

  it('skips a subsystem that declares no beforeQuit, and returns no failures for an empty list', async () => {
    expect(await runBeforeQuit([{ name: 'passive' }])).toEqual([])
    expect(await runBeforeQuit([])).toEqual([])
  })

  it('collects a throw as a beforeQuit failure, still runs the others, and never rejects', async () => {
    const boom = new Error('send failed')
    const ran = vi.fn(async () => {})
    const failures = await runBeforeQuit([
      { name: 'telemetry', beforeQuit: async () => { throw boom } },
      { name: 'other', beforeQuit: ran }
    ])
    expect(ran).toHaveBeenCalledOnce()
    expect(failures).toEqual([{ name: 'telemetry', phase: 'beforeQuit', error: boom, critical: false }])
  })
})
