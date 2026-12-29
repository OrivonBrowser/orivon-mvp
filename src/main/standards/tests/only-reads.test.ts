import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { ENS_DECLARATION } from '../../../packages/ens/integration/declaration.js'
import { ORIGIN, installed } from '../../integrations/tests/support.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { onlyReads } from '../only-reads.js'
import { createRegistryProviders } from '../registry-providers.js'
import { setup } from './hosted-fakes.js'

const view = createStandardRegistry(OFFICIAL_MODULES).asView()

const resolver = (uses: readonly string[], more: object = {}): Integration => ({
  type: 'name-resolution', id: 'names', name: 'Names', hosting: 'worker', entry: 'host.js', namespaces: ['.fixturens'], codes: ['NAMES_0_2'], uses: uses.map((code) => ({ code, why: 'reads' })), ...more
}) as never as Integration

describe('a declaration that only reads', () => {
  it('is a Worker with no capability whose codes are all reads', () => {
    expect(onlyReads(resolver(['ETH_NET_0_1_READONLY']), view)).toBe(true)
    expect(onlyReads(resolver([]), view)).toBe(true)
  })

  it('is not one that runs as a page or a component, which keeps things of its own', () => {
    expect(onlyReads(resolver(['ETH_NET_0_1_READONLY'], { hosting: 'page' }), view)).toBe(false)
    expect(onlyReads(resolver(['ETH_NET_0_1_READONLY'], { hosting: 'component' }), view)).toBe(false)
    expect(onlyReads(resolver(['ETH_NET_0_1_READONLY'], { hosting: undefined }), view)).toBe(false)
  })

  it('is not one that declares a capability', () => {
    expect(onlyReads(resolver([], { capabilities: { net: { https: { connect: ['node.example:443'] } } } }), view)).toBe(false)
  })

  it('is not one that uses a code that sends, signs or is not known', () => {
    for (const code of ['ETH_NET_0_1', 'ETH_0_1', 'NAMES_0_2', 'NOPE_0_1']) expect(onlyReads(resolver(['ETH_NET_0_1_READONLY', code]), view), code).toBe(false)
  })

  it('is what the resolver of .eth names is, so a site that asks it to change a name is answered with no question', () => {
    expect(onlyReads(ENS_DECLARATION, view)).toBe(true)
  })
})

describe('the provider of an installed row', () => {
  it('says that it only reads when its declaration does, in the list the router asks', () => {
    const { hosted, service } = setup()
    const rowOf = (id: string) => service.entries().find((entry) => entry.id === `${ORIGIN}#${id}`)!
    expect(service.install(installed(resolver(['ETH_NET_0_1_READONLY']), '.fixturens')).ok).toBe(true)
    expect(service.install(installed(resolver(['ETH_NET_0_1'], { id: 'sends', namespaces: ['.sends'] }), '.sends')).ok).toBe(true)
    expect(hosted.providerFor(rowOf('names'))?.onlyReads).toBe(true)
    expect(hosted.providerFor(rowOf('sends'))?.onlyReads).toBeUndefined()
    const table = createRegistryProviders({ integrations: service, held: () => [], coreFor: () => [], hosted: hosted.providerFor, registry: view })
    expect(table.providersFor('NAMES_0_2').map(({ keys, onlyReads: reads }) => [keys, reads])).toEqual([[['.fixturens'], true], [['.sends'], undefined]])
  })
})
