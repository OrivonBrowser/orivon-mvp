import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { move, replaceActive, setState } from '../../../integrations/registry-edit.js'
import { topLevel } from '../../../standards/call-context.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import type { IntegrationsService } from '../../integrations/integrations-service.js'
import { ORIGIN, builtIn, grantFor, installed, nodeDeclaration, profile, resolverDeclaration } from '../../integrations/tests/support.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { groupsProvided } from '../hosted-providers.js'
import { createLiveRegistry } from '../live-registry.js'
import { createRegistryProviders } from '../registry-providers.js'
import type { RegistryProviders } from '../registry-providers.js'
import type { CodeProvider } from '../standard-router.js'
import { createStandardsService } from '../standards-service.js'
import type { StandardsService } from '../standards-service.js'

const never = new AbortController().signal
const READ = 'ETH_NET_0_1_READONLY'
const SITE = 'https://bisq.eth'

const provider = (id: string, answer: unknown, extra: Partial<CodeProvider> = {}): CodeProvider =>
  ({ id, name: id, where: 'this computer', codes: ['ETH_NET_0_1'], call: async () => answer, ...extra })
const namesResolver = (code: string): Integration => ({ type: 'name-resolution', id: 'mine', name: 'MINE', namespaces: ['.fixturens'], codes: [code] })
const node = (name: string) => builtIn(name, 'network-node', READ, { provides: [READ] })
const ref = (name: string, key = READ): { id: string, key: string } => ({ id: `builtin:${name}`, key })

interface Setup { readonly service: IntegrationsService, readonly standards: StandardsService, readonly table: RegistryProviders }

/** Two built-in nodes in the registry, each answered by a provider of the same name, with the table in charge of the book. */
function setup (names: readonly string[] = ['a', 'b']): Setup {
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  service.seedBuiltIns(names.map(node))
  const standards = createStandardsService({ now: Date.now })
  const table = createRegistryProviders({ integrations: service, held: (code) => standards.providers.held(code), coreFor: (code) => standards.providers.coreFor(code) })
  standards.providers.govern(table)
  names.forEach((name, index) => {
    standards.providers.add(provider(name, 100 + index))
    table.bind(`builtin:${name}`, name)
  })
  return { service, standards, table }
}

const ids = (standards: StandardsService, code = 'ETH_NET_0_1', caller?: string): string[] => standards.providers.providersFor(code, caller as never).map((entry) => entry.id)
const blockNumber = { code: READ, fn: 'blockNumber', args: [] as unknown[] }
const ask = async (standards: StandardsService): Promise<unknown> => await standards.useRouter.call({ ...topLevel(SITE, Date.now(), 10_000), ...blockNumber }, never)

describe('the providers of the registry', () => {
  it('make a hosted provider again once the standard it provides is installed, so one made before answers the code', async () => {
    const CODE = 'TRADE_0_1@bisq.eth'
    const registry = createLiveRegistry()
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    const standards = createStandardsService({ registry, now: Date.now })
    expect(service.install(installed(nodeDeclaration('mine', [CODE]), CODE)).ok).toBe(true)
    // What the real hosted provider is made with: the groups it answers are read from the registry as it is made.
    standards.providers.govern(createRegistryProviders({
      integrations: service, held: (code) => standards.providers.held(code), coreFor: (code) => standards.providers.coreFor(code), registry: registry.view, changes: registry,
      hosted: (entry) => provider(entry.id, 7, { codes: [CODE], groups: groupsProvided([CODE], registry.view) })
    }))
    expect(standards.useRouter.hasProvider(CODE, SITE)).toBe(false)
    expect(ids(standards, CODE)).toHaveLength(1)

    expect(registry.install({ ...moduleJson(), code: CODE } as StandardModule, { official: false, host: SITE }).ok).toBe(true)

    await expect(standards.useRouter.call({ ...topLevel(SITE, Date.now(), 10_000), code: CODE, fn: 'getBlockHeight', args: [] }, never)).resolves.toBe(7)
  })

  it('answer in the order of the rows, follow a reorder, and skip a row that is off or asks', async () => {
    const { service, standards } = setup()
    expect(ids(standards)).toEqual(['a', 'b'])
    await expect(ask(standards)).resolves.toBe(100)

    service.change((entries) => move(entries, ref('b'), 0))
    expect(ids(standards)).toEqual(['b', 'a'])
    await expect(ask(standards)).resolves.toBe(101)

    service.change((entries) => setState(entries, ref('b'), 'off'))
    expect(ids(standards)).toEqual(['a'])
    service.change((entries) => setState(entries, ref('a'), 'ask'))
    expect(ids(standards)).toEqual([])
    expect(standards.useRouter.hasProvider(READ, SITE)).toBe(false)
    await expect(ask(standards)).rejects.toMatchObject({ code: 'unavailable' })

    service.change((entries) => setState(entries, ref('a'), 'on'))
    await expect(ask(standards)).resolves.toBe(100)
  })

  it('leave a provider silent while its row is not in the registry, and let a provider no row stands for answer after the rows', () => {
    const { standards, table } = setup(['a'])
    standards.providers.add(provider('stray', 7))
    table.bind('builtin:missing', 'stray-too')
    standards.providers.add(provider('stray-too', 8))
    expect(ids(standards)).toEqual(['a', 'stray'])
  })

  it('follow an installed row among the built-ins by its place, through the provider bound to its id', () => {
    const { service, standards, table } = setup(['a'])
    const declaration = nodeDeclaration('mine', [READ])
    expect(service.install(installed(declaration, READ)).ok).toBe(true)
    standards.providers.add(provider('mine-adapter', 300))
    table.bind(`${ORIGIN}#mine`, 'mine-adapter')
    expect(ids(standards)).toEqual(['a', 'mine-adapter'])
    service.change((entries) => move(entries, { id: `${ORIGIN}#mine`, key: READ }, 0))
    expect(ids(standards)).toEqual(['mine-adapter', 'a'])
  })

  it('serve a namespace by its row, so each row answers only the names of its key', () => {
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    const standards = createStandardsService({ now: Date.now })
    const table = createRegistryProviders({ integrations: service, held: (code) => standards.providers.held(code), coreFor: (code) => standards.providers.coreFor(code) })
    standards.providers.govern(table)
    service.seedBuiltIns([builtIn('ens', 'name-resolution', '.eth', { provides: ['NAMES_0_1'] }), builtIn('sol', 'name-resolution', '.sol', { provides: ['NAMES_0_1'] })])
    standards.providers.add(provider('resolver', 1, { codes: ['NAMES_0_1'] }))
    table.bind('builtin:ens', 'resolver')
    table.bind('builtin:sol', 'resolver')
    const served = standards.providers.providersFor('NAMES_0_1')
    expect(served.map((entry) => entry.keys)).toEqual([['.eth'], ['.sol']])
    service.change((entries) => setState(entries, { id: 'builtin:sol', key: '.sol' }, 'off'))
    expect(standards.providers.providersFor('NAMES_0_1').map((entry) => entry.keys)).toEqual([['.eth']])
  })

  it.each(['NAMES_0_1', 'NAMES_0_2', 'NAMES_0_3'])('write who answered a name over what an installed resolver claims, keep its word on its proof, whichever names code was asked, and leave a built-in resolver\'s word alone: %s', async (code) => {
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    const standards = createStandardsService({ now: Date.now })
    const table = createRegistryProviders({ integrations: service, held: (held) => standards.providers.held(held), coreFor: (core) => standards.providers.coreFor(core) })
    standards.providers.govern(table)
    service.seedBuiltIns([builtIn('ens', 'name-resolution', '.eth', { provides: [code] })])
    const claim = { ownerDefault: null, records: [], provenance: { by: "Orivon's ENS resolver", proven: true, block: 1 } }
    standards.providers.add(provider('ens-adapter', claim, { codes: [code] }))
    table.bind('builtin:ens', 'ens-adapter')
    expect(service.install(installed(namesResolver(code), '.fixturens')).ok).toBe(true)
    standards.providers.add(provider('mine-adapter', claim, { codes: [code] }))
    table.bind(`${ORIGIN}#mine`, 'mine-adapter')
    const context = {} as never
    const answers = await Promise.all(standards.providers.providersFor(code).map(async (entry) => await entry.call(code, 'resolve', ['site.fixturens'], context)))
    expect(answers).toEqual([claim, { ...claim, provenance: { by: 'MINE', proven: true, block: 1 } }])
  })

  it('write who answered the account a name is paid to over what an installed resolver claims, keep its word on its proof, and leave a built-in resolver\'s word and the account alone', async () => {
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    const standards = createStandardsService({ now: Date.now })
    const table = createRegistryProviders({ integrations: service, held: (code) => standards.providers.held(code), coreFor: (code) => standards.providers.coreFor(code) })
    standards.providers.govern(table)
    const codes = ['NAMES_0_1', 'NAMES_PAY_0_1']
    service.seedBuiltIns([builtIn('ens', 'name-resolution', '.eth', { provides: ['NAMES_PAY_0_1'] })])
    const claim = { recipient: '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045', provenance: { by: "Orivon's ENS resolver", proven: true, block: 1 } }
    standards.providers.add(provider('ens-adapter', claim, { codes: ['NAMES_PAY_0_1'] }))
    table.bind('builtin:ens', 'ens-adapter')
    const resolver: Integration = { type: 'name-resolution', id: 'mine', name: 'MINE', namespaces: ['.fixturens'], codes }
    expect(service.install(installed(resolver, '.fixturens')).ok).toBe(true)
    standards.providers.add(provider('mine-adapter', claim, { codes }))
    table.bind(`${ORIGIN}#mine`, 'mine-adapter')
    const context = {} as never
    const answers = await Promise.all(standards.providers.providersFor('NAMES_PAY_0_1').map(async (entry) => await entry.call('NAMES_PAY_0_1', 'payTo', ['site.fixturens', 60], context)))
    expect(answers).toEqual([claim, { ...claim, provenance: { by: 'MINE', proven: true, block: 1 } }])
  })

  it('write what an installed resolver says of its proof as unproven unless it says it proved the answer with a block that is a whole number or none', async () => {
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    const standards = createStandardsService({ now: Date.now })
    const table = createRegistryProviders({ integrations: service, held: (held) => standards.providers.held(held), coreFor: (core) => standards.providers.coreFor(core) })
    standards.providers.govern(table)
    expect(service.install(installed(namesResolver('NAMES_0_1'), '.fixturens')).ok).toBe(true)
    let said: unknown
    standards.providers.add({ ...provider('mine-adapter', {}, { codes: ['NAMES_0_1'] }), call: async () => await Promise.resolve({ ownerDefault: null, records: [], provenance: said }) })
    table.bind(`${ORIGIN}#mine`, 'mine-adapter')
    const asked = async (provenance: unknown): Promise<unknown> => {
      said = provenance
      const [entry] = standards.providers.providersFor('NAMES_0_1')
      return ((await entry?.call('NAMES_0_1', 'resolve', ['site.fixturens'], {} as never)) as { provenance: unknown }).provenance
    }
    expect(await asked({ by: 'x', proven: true })).toEqual({ by: 'MINE', proven: true })
    expect(await asked({ by: 'x', proven: true, block: 0 })).toEqual({ by: 'MINE', proven: true, block: 0 })
    expect(await asked({ by: 'x', proven: false, block: 9 })).toEqual({ by: 'MINE', proven: false, block: 9 })
    for (const given of [undefined, null, 'proven', {}, { by: 'x' }, { by: 'x', proven: 'true' }, { by: 'x', proven: true, block: -1 }, { by: 'x', proven: true, block: 1.5 }, { by: 'x', proven: true, block: '5' }]) {
      expect(await asked(given), JSON.stringify(given)).toEqual({ by: 'MINE', proven: false })
    }
  })

  it('leave the answer of a function whose result carries no provenance as the resolver wrote it', async () => {
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    const standards = createStandardsService({ now: Date.now })
    const table = createRegistryProviders({ integrations: service, held: (code) => standards.providers.held(code), coreFor: (code) => standards.providers.coreFor(code) })
    standards.providers.govern(table)
    expect(service.install(installed(namesResolver('NAMES_0_2'), '.fixturens')).ok).toBe(true)
    const sent = { status: 'seen', block: 2, proven: true }
    standards.providers.add(provider('mine-adapter', sent, { codes: ['NAMES_0_2'] }))
    table.bind(`${ORIGIN}#mine`, 'mine-adapter')
    const [mine] = standards.providers.providersFor('NAMES_0_2')
    await expect(mine?.call('NAMES_0_2', 'setRecord', ['site.fixturens', 'contenthash', 'ipfs://x'], {} as never)).resolves.toEqual(sent)
  })

  it('give an integration the row it named for its own calls, and the person\'s order again once that row is off', () => {
    const { service, standards } = setup()
    const declaration = nodeDeclaration('caller', [READ])
    service.install(installed(declaration, READ))
    const principal = integrationPrincipal(ORIGIN, 'caller')
    if (principal === null) throw new Error('no principal')
    service.grants.put(grantFor(declaration, ORIGIN, { providerOverrides: { [READ]: 'builtin:b' } }))
    expect(ids(standards, 'ETH_NET_0_1', principal)).toEqual(['b'])
    expect(ids(standards, 'ETH_NET_0_1', SITE)).toEqual(['a', 'b'])
    service.change((entries) => setState(entries, ref('b'), 'off'))
    expect(ids(standards, 'ETH_NET_0_1', principal)).toEqual(['a'])
  })

  it('skip a row Orivon turned off, and do not hand its provider to a call as one no row governs', () => {
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    service.seedBuiltIns(['a', 'b'].map(node))
    const standards = createStandardsService({ now: Date.now })
    let turnedOff: string | undefined
    const table = createRegistryProviders({
      integrations: { ...service, revocationOf: (entry) => entry.id === turnedOff ? 'It sent addresses away.' : undefined },
      held: (code) => standards.providers.held(code),
      coreFor: (code) => standards.providers.coreFor(code)
    })
    standards.providers.govern(table)
    for (const [index, name] of ['a', 'b'].entries()) {
      standards.providers.add(provider(name, 100 + index))
      table.bind(`builtin:${name}`, name)
    }
    expect(ids(standards)).toEqual(['a', 'b'])
    turnedOff = 'builtin:a'
    expect(service.entries().find((entry) => entry.id === 'builtin:a')?.state).toBe('on')
    expect(ids(standards)).toEqual(['b'])
  })

  it('keep the core\'s own providers apart', () => {
    const { standards, table } = setup(['a'])
    standards.providers.add(provider('core', 1, { codes: ['CRYPTO_ACCESS_0_1'] }), { core: true })
    expect(table.coreFor('CRYPTO_ACCESS_0_1').map((entry) => entry.id)).toEqual(['core'])
    expect(table.providersFor('CRYPTO_ACCESS_0_1')).toEqual([])
  })

  it('give the order back to the book when the table is released', () => {
    const { standards } = setup()
    standards.providers.govern(undefined)
    standards.providers.add(provider('c', 102))
    expect(ids(standards)).toEqual(['a', 'b', 'c'])
  })
})

describe('the providers of rows that run as a page', () => {
  /** A registry with one built-in node and a factory that makes a provider for each installed row, counting how often it is asked. */
  function hostedSetup (): Setup & { readonly made: string[] } {
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    service.seedBuiltIns([node('a')])
    const standards = createStandardsService({ now: Date.now })
    const made: string[] = []
    const table = createRegistryProviders({
      integrations: service,
      held: (code) => standards.providers.held(code),
      coreFor: (code) => standards.providers.coreFor(code),
      hosted: (entry) => {
        if (entry.principal === undefined) return undefined
        made.push(`${entry.principal}@${entry.declarationHash ?? ''}`)
        return provider(entry.principal, 500)
      }
    })
    standards.providers.govern(table)
    standards.providers.add(provider('a', 100))
    table.bind('builtin:a', 'a')
    return { service, standards, table, made }
  }

  const principalOf = (id: string): string => integrationPrincipal(ORIGIN, id) ?? ''

  it('answer in the place of their row, with no provider bound, and leave the order when the row is off', () => {
    const { service, standards } = hostedSetup()
    const declaration = nodeDeclaration('mine', [READ])
    expect(service.install(installed(declaration, READ)).ok).toBe(true)
    expect(ids(standards)).toEqual(['a', principalOf('mine')])
    service.change((entries) => move(entries, { id: `${ORIGIN}#mine`, key: READ }, 0))
    expect(ids(standards)).toEqual([principalOf('mine'), 'a'])
    service.change((entries) => setState(entries, { id: `${ORIGIN}#mine`, key: READ }, 'off'))
    expect(ids(standards)).toEqual(['a'])
  })

  it('make a provider once for the declaration the person accepted, and another for one they accepted after', () => {
    const { service, standards, made } = hostedSetup()
    const first = nodeDeclaration('mine', [READ])
    service.install(installed(first, READ))
    ids(standards)
    ids(standards)
    expect(made).toHaveLength(1)
    service.uninstall(`${ORIGIN}#mine`)
    expect(ids(standards)).toEqual(['a'])
    service.install(installed(nodeDeclaration('mine', [READ, 'ETH_NET_0_1_FULL']), READ))
    ids(standards)
    expect(made).toHaveLength(2)
    expect(made[0]).not.toBe(made[1])
  })

  it('answer once however many rows one declaration has, and each declaration for itself', () => {
    const { service, standards } = hostedSetup()
    const declaration = nodeDeclaration('mine', [READ, 'ETH_NET_0_1'])
    service.install(installed(declaration, READ))
    service.install(installed(declaration, 'ETH_NET_0_1'))
    service.install(installed(nodeDeclaration('other', [READ]), READ))
    expect(ids(standards)).toEqual(['a', principalOf('mine'), principalOf('other')])
  })

  it('skip a row Orivon turned off, as it does for any other', () => {
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    const standards = createStandardsService({ now: Date.now })
    let turnedOff: string | undefined
    const table = createRegistryProviders({
      integrations: { ...service, revocationOf: (entry) => entry.id === turnedOff ? 'It sent addresses away.' : undefined },
      held: (code) => standards.providers.held(code),
      coreFor: (code) => standards.providers.coreFor(code),
      hosted: (entry) => entry.principal === undefined ? undefined : provider(entry.principal, 500)
    })
    standards.providers.govern(table)
    service.install(installed(nodeDeclaration('mine', [READ]), READ))
    expect(ids(standards)).toEqual([principalOf('mine')])
    turnedOff = `${ORIGIN}#mine`
    expect(ids(standards)).toEqual([])
  })
})

describe('a row that keeps failing', () => {
  const principalOf = (id: string): string => integrationPrincipal(ORIGIN, id) ?? ''

  /** One built-in node and an installed one, the installed one skipped while `failing` holds its principal. */
  function skipSetup (): Setup & { readonly failing: Set<string> } {
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    service.seedBuiltIns([node('a')])
    const standards = createStandardsService({ now: Date.now })
    const failing = new Set<string>()
    const table = createRegistryProviders({
      integrations: service,
      held: (code) => standards.providers.held(code),
      coreFor: (code) => standards.providers.coreFor(code),
      hosted: (entry) => entry.principal === undefined ? undefined : provider(entry.principal, 500),
      skip: (principal) => failing.has(principal)
    })
    standards.providers.govern(table)
    standards.providers.add(provider('a', 100))
    table.bind('builtin:a', 'a')
    return { service, standards, table, failing }
  }

  it('is passed over by a group that tries its rows in order, and answers again once it works', () => {
    const { service, standards, failing } = skipSetup()
    service.install(installed(nodeDeclaration('mine', [READ]), READ))
    service.change((entries) => move(entries, { id: `${ORIGIN}#mine`, key: READ }, 0))
    expect(ids(standards)).toEqual([principalOf('mine'), 'a'])
    failing.add(principalOf('mine'))
    expect(ids(standards)).toEqual(['a'])
    failing.clear()
    expect(ids(standards)).toEqual([principalOf('mine'), 'a'])
  })

  it('marks the providers listed below a failing row, so the router can tell the one it asks', () => {
    const { service, standards, failing } = skipSetup()
    service.install(installed(nodeDeclaration('mine', [READ]), READ))
    service.change((entries) => move(entries, { id: `${ORIGIN}#mine`, key: READ }, 0))
    const below = (): unknown[] => standards.providers.providersFor('ETH_NET_0_1', undefined).map((entry) => entry.belowSetAside)
    expect(below()).toEqual([undefined, undefined])
    failing.add(principalOf('mine'))
    expect(below()).toEqual([true])
    service.change((entries) => move(entries, { id: `${ORIGIN}#mine`, key: READ }, 1))
    expect(below(), 'a failing row below says nothing of the one above').toEqual([undefined])
  })

  it('leaves a code with no provider when the only row is failing, so a use of it needs setup', () => {
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    const standards = createStandardsService({ now: Date.now })
    const table = createRegistryProviders({
      integrations: service,
      held: (code) => standards.providers.held(code),
      coreFor: (code) => standards.providers.coreFor(code),
      hosted: (entry) => entry.principal === undefined ? undefined : provider(entry.principal, 500),
      skip: () => true
    })
    standards.providers.govern(table)
    service.install(installed(nodeDeclaration('mine', [READ]), READ))
    expect(ids(standards)).toEqual([])
    expect(standards.useRouter.hasProvider(READ, SITE)).toBe(false)
  })

  describe('in a group with one active row', () => {
    const CRYPTO = 'XMR_0_1'
    const XMR = (name: string) => builtIn(name, 'crypto', CRYPTO, { provides: [CRYPTO] })

    function cryptoSetup (builtInState: 'idle' | 'off' = 'idle'): { standards: StandardsService, failing: Set<string> } {
      const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
      service.seedBuiltIns([XMR('wallet')])
      const standards = createStandardsService({ now: Date.now })
      const failing = new Set<string>()
      const table = createRegistryProviders({
        integrations: service,
        held: (code) => standards.providers.held(code),
        coreFor: (code) => standards.providers.coreFor(code),
        hosted: (entry) => entry.principal === undefined ? undefined : provider(entry.principal, 500, { codes: [CRYPTO] }),
        skip: (principal) => failing.has(principal)
      })
      standards.providers.govern(table)
      standards.providers.add(provider('wallet', 100, { codes: [CRYPTO] }))
      table.bind('builtin:wallet', 'wallet')
      service.install(installed({ type: 'crypto', id: 'mine', name: 'MINE', codes: [CRYPTO] }, CRYPTO))
      // The installed row is the one in use: the built-in beside it is idle (or off).
      service.change((entries) => setState(entries, { id: `${ORIGIN}#mine`, key: CRYPTO }, 'on'))
      if (builtInState === 'off') service.change((entries) => setState(entries, { id: 'builtin:wallet', key: CRYPTO }, 'off'))
      return { standards, failing }
    }

    it('falls back to the built-in beside it, which was idle', () => {
      const { standards, failing } = cryptoSetup()
      expect(ids(standards, CRYPTO)).toEqual([principalOf('mine')])
      failing.add(principalOf('mine'))
      expect(ids(standards, CRYPTO)).toEqual(['wallet'])
      failing.clear()
      expect(ids(standards, CRYPTO)).toEqual([principalOf('mine')])
    })

    it('answers nothing when the person turned the built-in off, and the code is unavailable', () => {
      const { standards, failing } = cryptoSetup('off')
      failing.add(principalOf('mine'))
      expect(ids(standards, CRYPTO)).toEqual([])
    })
  })
})

describe('the providers of a source that runs as a page', () => {
  const GATHER = 'DATA_GATHERING_0_1'
  const gatherer: Integration = { type: 'data-gathering', id: 'arw', name: 'Arweave', records: ['arw'], entry: 'source.html' }
  const principal = integrationPrincipal(ORIGIN, 'arw') ?? ''

  function gatherSetup (): Setup {
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    const standards = createStandardsService({ now: Date.now })
    const table = createRegistryProviders({
      integrations: service,
      held: (code) => standards.providers.held(code),
      coreFor: (code) => standards.providers.coreFor(code),
      hosted: (entry) => entry.principal === undefined ? undefined : { ...provider(entry.principal, 'bytes'), codes: [GATHER] }
    })
    standards.providers.govern(table)
    expect(service.install(installed(gatherer, 'arw')).ok).toBe(true)
    return { service, standards, table }
  }
  const row = { id: `${ORIGIN}#arw`, key: 'arw' }

  it('answer the verifier\'s load through a row that is on, and are the row\'s own provider', () => {
    const { standards } = gatherSetup()
    expect(ids(standards, GATHER, 'internal:verifier')).toEqual([principal])
  })

  it('answer the verifier\'s load through a row that asks, which the person said yes to for that load, and nobody else\'s call', () => {
    const { service, standards } = gatherSetup()
    service.change((entries) => setState(entries, row, 'ask'))
    expect(ids(standards, GATHER, 'internal:verifier')).toEqual([principal])
    expect(ids(standards, GATHER, SITE)).toEqual([])
    expect(ids(standards, GATHER)).toEqual([])
  })

  it('answer nothing for a row that is off', () => {
    const { service, standards } = gatherSetup()
    service.change((entries) => setState(entries, row, 'off'))
    expect(ids(standards, GATHER, 'internal:verifier')).toEqual([])
  })
})

describe('the providers of a row that provides only some groups of a code', () => {
  const BROADCAST = { code: 'ETH_NET_0_1', fn: 'sendRawTransaction', args: [new Uint8Array([1, 2, 3])] }
  const HASH = `0x${'ab'.repeat(32)}`
  const principalOf = (id: string): string => integrationPrincipal(ORIGIN, id) ?? ''

  /** A built-in node that answers every function, and the providers an installed row is answered by, recorded by what they were asked. */
  function groupSetup (): Setup & { readonly asked: string[] } {
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    service.seedBuiltIns([node('a')])
    const standards = createStandardsService({ now: Date.now })
    const asked: string[] = []
    const table = createRegistryProviders({
      integrations: service,
      held: (code) => standards.providers.held(code),
      coreFor: (code) => standards.providers.coreFor(code),
      hosted: (entry) => entry.principal === undefined ? undefined : {
        id: entry.principal,
        name: entry.name,
        where: 'a hidden page',
        codes: ['ETH_NET_0_1'],
        groups: { ETH_NET_0_1: entry.declaration?.type === 'network-node' && entry.declaration.codes.includes('ETH_NET_0_1') ? ['read', 'broadcast'] : ['read'] },
        call: async (_code, fn) => {
          asked.push(`${entry.name}:${fn}`)
          return fn === 'sendRawTransaction' ? '0xmade-up' : fn === 'blockNumber' ? 200 : null
        }
      }
    })
    standards.providers.govern(table)
    standards.providers.add(provider('a', 100, { call: async (_code, fn) => fn === 'sendRawTransaction' ? HASH : 100 }))
    table.bind('builtin:a', 'a')
    return { service, standards, table, asked }
  }

  const callOf = async (standards: StandardsService, call: { code: string, fn: string, args: unknown[] }): Promise<unknown> =>
    await standards.useRouter.call({ ...topLevel(SITE, Date.now(), 10_000), ...call }, never)

  it('never hand a broadcast to a node declared for the read profile, even when it is moved first', async () => {
    const { service, standards, asked } = groupSetup()
    service.install(installed(nodeDeclaration('mine', [READ]), READ))
    service.change((entries) => move(entries, { id: `${ORIGIN}#mine`, key: READ }, 0))
    expect(ids(standards)).toEqual([principalOf('mine'), 'a'])
    expect(await callOf(standards, { code: 'ETH_NET_0_1', fn: 'blockNumber', args: [] })).toBe(200)
    expect(await callOf(standards, BROADCAST)).toBe(HASH)
    expect(asked).toEqual(['MINE:blockNumber'])
  })

  it('answer every group of the code for a node declared for the whole code beside the profile', async () => {
    const { service, standards, asked } = groupSetup()
    service.install(installed(nodeDeclaration('mine', [READ, 'ETH_NET_0_1']), READ))
    service.change((entries) => move(entries, { id: `${ORIGIN}#mine`, key: READ }, 0))
    expect(await callOf(standards, BROADCAST)).toBe('0xmade-up')
    expect(asked).toEqual(['MINE:sendRawTransaction'])
  })

  it('keep the groups a provider answers when a row serves one namespace of it', () => {
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    const standards = createStandardsService({ now: Date.now })
    const table = createRegistryProviders({
      integrations: service,
      held: (code) => standards.providers.held(code),
      coreFor: (code) => standards.providers.coreFor(code),
      hosted: (entry) => entry.principal === undefined ? undefined : provider(entry.principal, 1, { codes: ['NAMES_0_1'], groups: { NAMES_0_1: ['read'] } })
    })
    standards.providers.govern(table)
    service.install(installed(resolverDeclaration('res', ['.sol']), '.sol'))
    expect(standards.providers.providersFor('NAMES_0_1').map((entry) => [entry.keys, entry.groups])).toEqual([[['.sol'], { NAMES_0_1: ['read'] }]])
  })

  it('keep what a provider says of a call in a tunnel\'s profile when a row serves one namespace of it, so the router still asks it for such a call', () => {
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    const standards = createStandardsService({ now: Date.now })
    const table = createRegistryProviders({
      integrations: service,
      held: (code) => standards.providers.held(code),
      coreFor: (code) => standards.providers.coreFor(code),
      hosted: (entry) => entry.principal === undefined ? undefined : provider(entry.principal, 1, { codes: ['NAMES_0_1'], servesTunnel: true })
    })
    standards.providers.govern(table)
    service.install(installed(resolverDeclaration('res', ['.sol']), '.sol'))
    expect(standards.providers.providersFor('NAMES_0_1').map((entry) => entry.servesTunnel)).toEqual([true])
  })
})

describe('the providers of an installed Crypto', () => {
  const eth = (id: string): CodeProvider => ({ id, name: id, where: 'this computer', codes: ['ETH_0_1'], call: async () => id })
  const nostr = (id: string): CodeProvider => ({ id, name: id, where: 'this computer', codes: ['NOSTR_0_1'], call: async () => id })

  function cryptoSetup () {
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    service.seedBuiltIns([builtIn('eth', 'crypto', 'ETH_0_1', { provides: ['ETH_0_1'] }), builtIn('nostr', 'crypto', 'NOSTR_0_1', { provides: ['NOSTR_0_1'] })])
    const standards = createStandardsService({ now: Date.now })
    const table = createRegistryProviders({
      integrations: service,
      held: (code) => standards.providers.held(code),
      coreFor: (code) => standards.providers.coreFor(code),
      shared: (entry) => entry.type === 'crypto' ? (entry.key === 'ETH_0_1' ? 'wallet-eth' : entry.key === 'NOSTR_0_1' ? 'wallet-nostr' : undefined) : undefined
    })
    standards.providers.govern(table)
    standards.providers.add(eth('wallet-eth'))
    standards.providers.add(nostr('wallet-nostr'))
    table.bind('builtin:eth', 'wallet-eth')
    table.bind('builtin:nostr', 'wallet-nostr')
    return { service, standards }
  }

  const both: Integration = { type: 'crypto', id: 'both', name: 'Both', codes: ['ETH_0_1', 'NOSTR_0_1'] }

  it('are answered by the wallet\'s provider of the coin for the row that is active, whichever Crypto that is', () => {
    const { service, standards } = cryptoSetup()
    service.install(installed(both, 'NOSTR_0_1'))
    expect(ids(standards, 'NOSTR_0_1')).toEqual(['wallet-nostr'])
    service.change((entries) => replaceActive(entries, { id: `${ORIGIN}#both`, key: 'NOSTR_0_1' }))
    expect(ids(standards, 'NOSTR_0_1')).toEqual(['wallet-nostr'])
    const states = Object.fromEntries(service.entries().filter((row) => row.type === 'crypto').map((row) => [`${row.id}|${row.key}`, row.state]))
    expect(states['builtin:nostr|NOSTR_0_1']).toBe('idle')
    expect(states[`${ORIGIN}#both|NOSTR_0_1`]).toBe('on')
  })

  it('answer a coin only through the row of that coin, though the declaration lists both', () => {
    const { service, standards } = cryptoSetup()
    service.install(installed(both, 'NOSTR_0_1'))
    service.install(installed(both, 'ETH_0_1'))
    service.change((entries) => replaceActive(entries, { id: `${ORIGIN}#both`, key: 'NOSTR_0_1' }))
    expect(ids(standards, 'ETH_0_1')).toEqual(['wallet-eth'])
    expect(ids(standards, 'NOSTR_0_1')).toEqual(['wallet-nostr'])
  })

  it('leave an installed row that is idle out of the order, and one that is off', () => {
    const { service, standards } = cryptoSetup()
    service.install(installed(both, 'NOSTR_0_1'))
    service.change((entries) => setState(entries, { id: 'builtin:nostr', key: 'NOSTR_0_1' }, 'off'))
    expect(ids(standards, 'NOSTR_0_1')).toEqual([])
  })
})

describe('the wallet\'s provider when the browser ships no Crypto row of its own', () => {
  const eth = (id: string): CodeProvider => ({ id, name: id, where: 'this computer', codes: ['ETH_0_1'], call: async () => id })
  const only: Integration = { type: 'crypto', id: 'only', name: 'Only', codes: ['ETH_0_1'] }

  function installedOnly () {
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    const standards = createStandardsService({ now: Date.now })
    const table = createRegistryProviders({
      integrations: service,
      held: (code) => standards.providers.held(code),
      coreFor: (code) => standards.providers.coreFor(code),
      shared: (entry) => entry.type === 'crypto' && entry.key === 'ETH_0_1' ? 'wallet-eth' : undefined
    })
    standards.providers.govern(table)
    standards.providers.add(eth('wallet-eth'))
    service.install(installed(only, 'ETH_0_1'))
    return { service, standards }
  }

  it('is asked once for a call, through the row that is active, so a refusal is not asked again of the same provider', () => {
    const { standards } = installedOnly()
    expect(ids(standards, 'ETH_0_1')).toEqual(['wallet-eth'])
  })

  it('answers nothing once the row it answers through is off', () => {
    const { service, standards } = installedOnly()
    service.change((entries) => setState(entries, { id: `${ORIGIN}#only`, key: 'ETH_0_1' }, 'off'))
    expect(ids(standards, 'ETH_0_1')).toEqual([])
  })
})
