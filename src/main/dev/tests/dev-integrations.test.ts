import { afterEach, describe, expect, it } from 'vitest'
import { devIntegrationsHook, devTurnedOffOf, exposeIntegrationsForTests, exposeRoutingForTests } from '../dev-integrations.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import { ORIGIN, builtIn, grantFor, installed, profile, resolverDeclaration } from '../../integrations/tests/support.js'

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

  it('sets one grant item of an installed row\'s record, replacing the item of that id, and answers false where there is no row or record', () => {
    const registry = service()
    const declaration = resolverDeclaration('names', ['.one'])
    const hook = devIntegrationsHook(registry)
    expect(hook.setGrantItem(`${ORIGIN}#names`, { id: 'name-gateways', risk: 6, optional: true, on: true })).toBe(false)
    expect(hook.install(installed(declaration, '.one'))).toBe(true)
    expect(hook.setGrantItem(`${ORIGIN}#names`, { id: 'name-gateways', risk: 6, optional: true, on: true })).toBe(false)
    const record = grantFor(declaration)
    registry.grants.put(record)
    expect(hook.setGrantItem(`${ORIGIN}#names`, { id: 'name-gateways', risk: 6, optional: true, on: true })).toBe(true)
    expect(registry.grants.get(record.principal)?.grants).toEqual([...record.grants, { id: 'name-gateways', risk: 6, optional: true, on: true }])
    expect(hook.setGrantItem(`${ORIGIN}#names`, { id: 'name-gateways', risk: 6, optional: true, on: false })).toBe(true)
    expect(registry.grants.get(record.principal)?.grants.filter((item) => item.id === 'name-gateways')).toEqual([{ id: 'name-gateways', risk: 6, optional: true, on: false }])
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
