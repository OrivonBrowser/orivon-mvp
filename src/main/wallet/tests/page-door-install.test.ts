// The page doors put together over the process (`../page-door-install.ts`): published once, and fed by the two places a connection changes.
import type { App } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import type { Broker } from '../../../broker/broker-contracts.js'
import { createSubsystemContext, publishBroker, publishIntegrations, publishStandards } from '../../registry.js'
import { createStandardsService } from '../../standards/standards-service.js'
import { installPageDoors, whyUnavailable } from '../page-door-install.js'

const touched = vi.hoisted(() => vi.fn())
vi.mock('../page-door-events.js', () => ({ createDoorEvents: () => ({ touched, told: () => {}, poll: async () => null }) }))
vi.mock('../installed-cryptos.js', () => ({ installedCryptosOf: () => ({ effective: (entries: unknown) => entries }), callHost: async () => null }))
vi.mock('../../shell/page-doors-arg.js', () => ({ providePageDoors: () => {} }))

const ORIGIN = 'https://dapp.example'
const wallet = { service: {} as never, triage: {} as never }

function installed () {
  const ctx = createSubsystemContext({ getPath: () => '/nonexistent' } as unknown as App)
  publishStandards(ctx, createStandardsService())
  publishIntegrations(ctx, { entries: () => [], onChange: () => () => {} } as never)
  const grants: Array<(origin: string, scope?: 'capability' | 'code') => void> = []
  publishBroker(ctx, { onGrantsChanged: (listener: (origin: string, scope?: 'capability' | 'code') => void) => { grants.push(listener); return () => {} } } as unknown as Broker)
  const connections: Array<() => void> = []
  const deps = { switchOff: () => {}, onChange: (listener: () => void) => { connections.push(listener); return () => {} } }
  const doors = installPageDoors(ctx, { connections: deps }, { wallet })
  touched.mockClear()
  return { ctx, doors, grants, connections, deps }
}

describe('why a window has no Account', () => {
  it('is the window itself in a private session, and no account in a normal window', () => {
    expect(whyUnavailable({ privateSession: true })).toBe('private')
    expect(whyUnavailable({ privateSession: false })).toBe('no-account')
  })
})

describe('the page doors main publishes', () => {
  it('are published on the context once, and refused before the standards have started', () => {
    const early = createSubsystemContext({} as unknown as App)
    expect(() => { installPageDoors(early, { connections: { switchOff: () => {}, onChange: () => () => {} } }, { wallet }) }).toThrow('the standards have not started')
    const { ctx, grants, connections, deps } = installed()
    expect(typeof ctx.compat?.doors?.request).toBe('function')
    expect(() => { installPageDoors(ctx, { connections: deps }, { wallet }) }).toThrow()
    expect([grants.length, connections.length]).toEqual([1, 1])
  })

  it('wake waiting pages when the wallet\'s own connections change, and when the wallet asks', () => {
    const { connections, doors } = installed()
    connections[0]?.()
    expect(touched).toHaveBeenLastCalledWith(undefined)
    doors.touched(ORIGIN)
    expect(touched).toHaveBeenLastCalledWith(ORIGIN)
  })

  it('wake the pages of an origin whose code grants changed, as the site-info switch does, and not for a capability grant', () => {
    const { grants } = installed()
    grants[0]?.(ORIGIN, 'capability')
    expect(touched).not.toHaveBeenCalled()
    grants[0]?.(ORIGIN, 'code')
    expect(touched).toHaveBeenCalledWith(ORIGIN)
  })
})
