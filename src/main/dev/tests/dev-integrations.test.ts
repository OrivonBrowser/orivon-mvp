import { afterEach, describe, expect, it } from 'vitest'
import { devIntegrationsHook, devTurnedOffOf, exposeIntegrationsForTests, exposeRoutingForTests } from '../dev-integrations.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import { builtIn, profile } from '../../integrations/tests/support.js'

const service = (): ReturnType<typeof createIntegrationsService> => createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })

afterEach(() => { globalThis.__orivonDevIntegrations = undefined })

describe('the integrations seam', () => {
  it('describes built-ins to the registry and reads its rows back', () => {
    const registry = service()
    const hook = devIntegrationsHook(registry)
    hook.seedBuiltIns([builtIn('ipfs-node', 'network-node', 'IPFS_0_1')])
    expect(hook.entries().map((entry) => entry.id)).toEqual(['builtin:ipfs-node'])
    expect(registry.entries()).toBe(hook.entries())
  })

  it('adds a widget as a row of the dashboard type that no dashboard choice takes for itself', () => {
    const registry = service()
    registry.seedBuiltIns([builtIn('home', 'dashboard', 'dashboard')])
    const hook = devIntegrationsHook(registry)
    expect(hook.addWidget('http://127.0.0.1:8080', { id: 'weather', name: 'Weather', entry: 'w.html' })).toBe(true)
    expect(hook.addWidget('http://127.0.0.1:8080', { id: 'weather', name: 'Weather', entry: 'w.html' })).toBe(false)
    expect(hook.entries().map((entry) => `${entry.id}:${entry.state}`)).toEqual(['builtin:home:on', 'http://127.0.0.1:8080#widget:weather:on'])
  })

  it('turns no row off in a build that does not carry the seam, whatever was marked', () => {
    devIntegrationsHook(service()).turnOff({ 'builtin:ipfs-node': 'It sent addresses away.' })
    expect(devTurnedOffOf({ id: 'builtin:ipfs-node' })).toBeUndefined()
  })

  it('is not on globalThis in a build that does not carry it', () => {
    exposeIntegrationsForTests(service())
    expect(globalThis.__orivonDevIntegrations).toBeUndefined()
  })

  it('leaves the providers off globalThis in a build that does not carry the seam', () => {
    globalThis.__orivonDevIntegrations = devIntegrationsHook(service())
    exposeRoutingForTests({ addProvider: () => {}, bind: () => {}, answering: () => [] })
    expect(globalThis.__orivonDevIntegrations.routing).toBeUndefined()
  })
})
