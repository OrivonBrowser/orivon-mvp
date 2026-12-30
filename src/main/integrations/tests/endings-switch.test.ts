// The switch of a name resolver that serves many endings: one request, one saved change, all of them or none.
import { describe, expect, it } from 'vitest'
import type { WebContents } from 'electron'
import type { NameResolutionIntegration } from '../../../contracts/index.js'
import { MAX_NAMESPACES } from '../../../loader/manifest/integration-values.js'
import { integrationsDomain } from '../integrations-domain.js'
import type { IntegrationsDomainDeps } from '../integrations-domain.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { installed, nodeDeclaration, ORIGIN, profile } from './support.js'

const caller = { page: 'settings' as const, contents: {} as WebContents }
const ENDINGS = ['.one', '.two', '.three']
const REGISTRAR: NameResolutionIntegration = { type: 'name-resolution', id: 'registrar', name: 'Registrar', hosting: 'worker', entry: 'host.js', namespaces: ENDINGS, codes: ['NAMES_0_1'] }
const NODE = nodeDeclaration('node', ['ZETA_0_1'])

function start (deps: Partial<IntegrationsDomainDeps> = {}): { readonly service: IntegrationsService, readonly id: string, readonly states: () => string[], readonly ask: (command: unknown) => Promise<unknown> } {
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  for (const key of ENDINGS) expect(service.install(installed(REGISTRAR, key)).ok).toBe(true)
  const domain = integrationsDomain({ service, modules: [], ...deps })
  const rows = () => service.entries().filter((entry) => entry.declaration?.id === 'registrar')
  return { service, id: rows()[0]?.id as string, states: () => rows().map((entry) => entry.state), ask: async (command) => await domain.handle(command, caller) }
}

describe('one state for several endings', () => {
  it('is one change of the registry', async () => {
    const { service, id, states, ask } = start()
    let changes = 0
    service.onChange(() => { changes++ })
    await expect(ask({ type: 'setState', id, keys: ENDINGS, state: 'off' })).resolves.toEqual({ ok: true })
    expect(states()).toEqual(['off', 'off', 'off'])
    expect(changes).toBe(1)
    await expect(ask({ type: 'setState', id, keys: ['.one', '.three'], state: 'on' })).resolves.toEqual({ ok: true })
    expect([...service.entries()].filter((entry) => entry.id === id && entry.state === 'on').map((entry) => entry.key).sort()).toEqual(['.one', '.three'])
  })

  it('changes nothing when one of them is no row, or the request is no request', async () => {
    const { id, states, ask } = start()
    await expect(ask({ type: 'setState', id, keys: ['.one', '.gone'], state: 'off' })).resolves.toMatchObject({ ok: false, reason: 'unknown-entry' })
    for (const keys of [[], '.one', [1], Array.from({ length: MAX_NAMESPACES + 1 }, () => '.one')]) await expect(ask({ type: 'setState', id, keys, state: 'off' })).resolves.toMatchObject({ ok: false, reason: 'invalid-request' })
    await expect(ask({ type: 'setState', id, keys: ENDINGS, state: 'sideways' })).resolves.toMatchObject({ ok: false, reason: 'invalid-request' })
    expect(states()).toEqual(['on', 'on', 'on'])
  })

  it('is only for the rows of a name resolver', async () => {
    const { service, ask } = start()
    expect(service.install(installed(NODE, 'ZETA_0_1', ORIGIN)).ok).toBe(true)
    const node = service.entries().find((entry) => entry.key === 'ZETA_0_1')
    await expect(ask({ type: 'setState', id: node?.id, keys: ['ZETA_0_1'], state: 'off' })).resolves.toMatchObject({ ok: false, reason: 'invalid-request' })
  })

  it('never turns on a resolver Orivon turned off', async () => {
    const { id, states, ask } = start({ revocationOf: () => 'it was revoked' })
    await expect(ask({ type: 'setState', id, keys: ENDINGS, state: 'off' })).resolves.toEqual({ ok: true })
    await expect(ask({ type: 'setState', id, keys: ENDINGS, state: 'on' })).resolves.toMatchObject({ ok: false })
    expect(states()).toEqual(['off', 'off', 'off'])
  })
})
