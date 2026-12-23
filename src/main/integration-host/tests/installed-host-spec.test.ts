import { describe, expect, it } from 'vitest'
import type { DataGatheringIntegration, Integration, NetworkNodeIntegration } from '../../../contracts/index.js'
import { TEST_HOST_MARK, integrationPrincipal, parsePrincipal, parseTestPrincipal, testPrincipal } from '../../../broker/policy/principal.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import { BROWSER_SCOPE } from '../../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { LoaderStorage } from '../../../loader/index.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { BACKGROUND_GRANT_ID } from '../../../standards/risk-table.js'
import { slugOf, unpackedOrigin } from '../../../integrations/unpacked-origin.js'
import { ORIGIN, grantFor, installed, seeded } from '../../integrations/tests/support.js'
import { partitionOfKind, partitionsOfKind } from '../host-partition.js'
import { checkedHostSpec, functionsAnsweredBy, hostProvides, installedHostSpec, libraryLinks } from '../installed-host-spec.js'
import { IDLE_MS, SHORT_IDLE_MS } from '../../../integrations/lifetime.js'

const HASH = 'b'.repeat(64)
const BUNDLES = {} as unknown as LoaderStorage
const NET = { net: { https: { connect: ['node.example:443'] } } } as const
const node = { type: 'network-node', id: 'node', name: 'Node', codes: ['BTC_NET_0_1'], entry: 'node.html', capabilities: NET } as const
const principal = integrationPrincipal(ORIGIN, 'node')!

const grantOf = (extra: Partial<IntegrationGrant> = {}): IntegrationGrant => grantFor(node, ORIGIN, { bundleHash: HASH, ...extra })

function specOf (entries: readonly IntegrationEntry[], grant: IntegrationGrant | undefined = grantOf(), who = principal, agentsOn = true): ReturnType<typeof installedHostSpec> {
  const grants = { get: (asked: string) => (asked === grant?.principal ? grant : undefined) }
  return installedHostSpec({ entries: () => entries, grants } as unknown as Parameters<typeof installedHostSpec>[0], BUNDLES, who, () => [], agentsOn)
}

const rows = (declaration: Integration = node): readonly IntegrationEntry[] => seeded(installed(declaration, 'BTC_NET_0_1'))

describe('installedHostSpec', () => {
  it('reads the origin, the declaration, the entry address and the pinned bundle from the registry and the record', () => {
    expect(specOf(rows())).toEqual({
      principal,
      origin: ORIGIN,
      declarationId: 'node',
      kind: 'installed',
      allowedInPrivate: false,
      background: false,
      egress: true,
      idleMs: IDLE_MS,
      provides: {},
      tunnel: false,
      entryUrl: `${ORIGIN}/node.html`,
      source: { storage: BUNDLES, bundleHash: HASH }
    })
  })

  it('lets a private window run the host of a folder\'s row exactly when the person allowed that row there, as for a site\'s', () => {
    const folder = unpackedOrigin(slugOf('/home/dev/my-names', 'ab'.repeat(32)))
    const who = integrationPrincipal(folder, 'node')!
    const spec = (privateWindows?: boolean): ReturnType<typeof installedHostSpec> => specOf(seeded(installed(node, 'BTC_NET_0_1', folder)).map((row) => ({ ...row, ...(privateWindows === undefined ? {} : { privateWindows }) })), grantFor(node, folder, { bundleHash: HASH }), who)
    expect(spec()).toMatchObject({ origin: folder, allowedInPrivate: false })
    expect(spec(true)).toMatchObject({ origin: folder, allowedInPrivate: true })
    expect(spec(false)).toMatchObject({ origin: folder, allowedInPrivate: false })
  })

  it('gives a host `net` when its declaration declares a socket kind of any scope, and not when it declares none', () => {
    const open = (declaration: Integration, id: string): ReturnType<typeof installedHostSpec> => specOf(seeded(installed(declaration, declaration.type === 'network-node' ? 'BTC_NET_0_1' : declaration.type === 'protocol' ? 'peers' : BROWSER_SCOPE)), grantFor(declaration, ORIGIN, { bundleHash: HASH }), integrationPrincipal(ORIGIN, declaration.id)!)
    const peers: Integration = { type: 'protocol', id: 'peers', name: 'Peers', schemes: ['peers'], entry: 'node.html' }
    expect(open(peers, 'peers')).toMatchObject({ egress: false })
    expect(open({ ...peers, capabilities: { net: { tcp: { connect: ['a.example:443'] } } } }, 'peers')).toMatchObject({ egress: true })
    expect(open({ ...peers, capabilities: { net: { https: { connect: ['a.example:443'] } } } }, 'peers')).toMatchObject({ egress: true })
    expect(open({ ...peers, capabilities: { net: { tcp: { listen: { local: ['30000-30010'] } } } } }, 'peers')).toMatchObject({ egress: true })
    expect(open({ ...peers, capabilities: { net: { udp: { send: ['a.example:6881'] } } } }, 'peers')).toMatchObject({ egress: true })
    expect(open({ ...peers, capabilities: { fs: {} } }, 'peers')).toMatchObject({ egress: false })
    expect(open({ type: 'network-node', id: 'node', name: 'Node', codes: ['BTC_NET_0_1'], entry: 'node.html' }, 'node')).toMatchObject({ egress: false })
  })


  it('gives a tunnel its surface only with `net`, and a host that gains or loses a socket kind is told so by the spec it is started with', () => {
    const tunnel: Integration = { type: 'tunnel', id: 'tun', name: 'Tun', kinds: ['tcp'], entry: 'node.html' }
    const who = integrationPrincipal(ORIGIN, 'tun')!
    const spec = (declaration: Integration): ReturnType<typeof installedHostSpec> => specOf(seeded(installed(declaration, BROWSER_SCOPE)), grantFor(declaration, ORIGIN, { bundleHash: HASH }), who)
    expect(spec(tunnel)).toMatchObject({ egress: false, tunnel: false })
    expect(spec({ ...tunnel, capabilities: NET })).toMatchObject({ egress: true, tunnel: true })
  })

  it('resolves the declared entry against the origin, whatever way it is written', () => {
    const written: Integration = { ...node, entry: 'app/./index.html' }
    expect(specOf(rows(written), grantFor(written, ORIGIN, { bundleHash: HASH }))?.entryUrl).toBe(`${ORIGIN}/app/index.html`)
  })

  it.each([
    ['an address that is not an integration\'s', 'site:https://site.example'],
    ['a principal no row holds', 'integration:https://other.example#node']
  ])('has no host for %s', (_name, who) => {
    expect(specOf(rows(), undefined, who as typeof principal)).toBeNull()
  })

  it('has no host when the record holds no bundle hash, because nothing was pinned to serve', () => {
    const { bundleHash: _unpinned, ...unpinned } = grantOf()
    expect(specOf(rows(), unpinned)).toBeNull()
  })

  it('has no host when there is no record of what the person accepted', () => {
    expect(specOf(rows(), { ...grantOf(), principal: 'integration:https://other.example#node' })).toBeNull()
  })

  it('has no host when every row is off, and one when a single row is still on', () => {
    const [row] = rows()
    expect(specOf([{ ...row!, state: 'off' }])).toBeNull()
    const second: IntegrationEntry = { ...row!, id: `${row!.id}-2`, key: 'ETH_NET_0_1', state: 'on' }
    expect(specOf([{ ...row!, state: 'off' }, second])).not.toBeNull()
  })

  it('has no host for an integration that runs no page of its own', () => {
    const data: Integration = { type: 'search', id: 'node', name: 'Search', url: 'https://s.example/?q=%s' }
    expect(specOf(seeded(installed(data, 'search')), grantFor(data, ORIGIN, { bundleHash: HASH }))).toBeNull()
  })

  it('has no host for a built-in, which is the browser\'s own', () => {
    const [row] = rows()
    expect(specOf([{ ...row!, builtIn: true } as unknown as IntegrationEntry])).toBeNull()
  })

  it('allows a private window only when every row that is on was allowed there by the person', () => {
    const [row] = rows()
    expect(specOf([{ ...row!, privateWindows: true }])?.allowedInPrivate).toBe(true)
    const second: IntegrationEntry = { ...row!, id: `${row!.id}-2`, key: 'ETH_NET_0_1', privateWindows: false }
    expect(specOf([{ ...row!, privateWindows: true }, second])?.allowedInPrivate).toBe(false)
    expect(specOf([{ ...row!, privateWindows: true }, { ...second, state: 'off' }])?.allowedInPrivate).toBe(true)
  })

  it('marks a tunnel that holds its reach, and no other type, so only its host is given provideTunnel and opens streams', () => {
    const relay: Integration = { type: 'tunnel', id: 'node', name: 'Relay', kinds: ['tcp'], entry: 'relay.html', capabilities: NET }
    const tunnelRows = seeded(installed(relay, BROWSER_SCOPE))
    expect(specOf(tunnelRows, grantFor(relay, ORIGIN, { bundleHash: HASH }))).toMatchObject({ egress: true, tunnel: true })
    const closed: Integration = { type: 'tunnel', id: 'node', name: 'Relay', kinds: ['tcp'], entry: 'relay.html' }
    expect(specOf(seeded(installed(closed, BROWSER_SCOPE)), grantFor(closed, ORIGIN, { bundleHash: HASH }))).toMatchObject({ egress: false, tunnel: false })
    expect(specOf(rows())).toMatchObject({ egress: true, tunnel: false })
  })

  it('marks a tunnel whose kinds hold udp, and no other, so only its host takes a datagram opener', () => {
    const relay = (kinds: ('tcp' | 'udp')[]): Integration => ({ type: 'tunnel', id: 'node', name: 'Relay', kinds, entry: 'relay.html', capabilities: NET })
    const of = (declaration: Integration): unknown => specOf(seeded(installed(declaration, BROWSER_SCOPE)), grantFor(declaration, ORIGIN, { bundleHash: HASH }))?.tunnelDatagrams
    expect(of(relay(['tcp', 'udp']))).toBe(true)
    expect(of(relay(['tcp']))).toBeUndefined()
  })

  it('runs in the background only when the declaration asks to and the person left that switch on', () => {
    const asking: Integration = { ...node, background: true }
    const on = (value: boolean, declaration: Integration = asking): IntegrationGrant => grantFor(declaration, ORIGIN, { bundleHash: HASH, grants: [{ id: 'network-node', risk: 8, optional: false, on: true }, { id: BACKGROUND_GRANT_ID, risk: 3, optional: true, on: value }] })
    expect(specOf(rows(asking), on(true))?.background).toBe(true)
    expect(specOf(rows(asking), on(false))?.background).toBe(false)
    expect(specOf(rows(asking), grantFor(asking, ORIGIN, { bundleHash: HASH }))?.background).toBe(false)
    expect(specOf(rows(), on(true, node))?.background).toBe(false)
  })
})

describe('installedHostSpec for an AI agent', () => {
  const agent: Integration = { type: 'ai-agent', id: 'helper', name: 'Helper', entry: 'agent.html', panel: 'panel.html', uses: [{ code: 'ETH_NET_0_1_READONLY', why: 'Reads the chain.' }] }
  const agentPrincipal = integrationPrincipal(ORIGIN, 'helper')!
  const agentRows = seeded(installed(agent, 'ai-agent'))
  /** The grants an agent's record holds when the person left everything on, the grant of its own type and a network-shaped one among them. */
  const everythingOn = (): IntegrationGrant => grantFor(agent, ORIGIN, { bundleHash: HASH, grants: [{ id: 'ai-agent', risk: 7, optional: false, on: true }, { id: 'network-node', risk: 8, optional: false, on: true }, { id: 'tunnel', risk: 9, optional: false, on: true }] })
  const agentSpec = (entries: readonly IntegrationEntry[], agentsOn = true): ReturnType<typeof installedHostSpec> => specOf(entries, everythingOn(), agentPrincipal, agentsOn)

  it('is a hidden page with no network, no tunnel and nothing it answers, whatever grant its record holds', () => {
    expect(agentSpec(agentRows)).toEqual({
      principal: agentPrincipal,
      origin: ORIGIN,
      declarationId: 'helper',
      kind: 'installed',
      allowedInPrivate: false,
      background: false,
      egress: false,
      provides: {},
      tunnel: false,
      idleMs: IDLE_MS,
      agent: true,
      entryUrl: `${ORIGIN}/agent.html`,
      source: { storage: BUNDLES, bundleHash: HASH }
    })
  })

  it('has no host while it is not the agent in use, and none while it is off', () => {
    const [row] = agentRows
    expect(agentSpec([{ ...row!, state: 'on' }])).not.toBeNull()
    expect(agentSpec([{ ...row!, state: 'idle' }])).toBeNull()
    expect(agentSpec([{ ...row!, state: 'off' }])).toBeNull()
  })

  it('has no host while the switch for AI agents is off, whatever its row says', () => {
    const [row] = agentRows
    expect(agentSpec([{ ...row!, state: 'on' }], false)).toBeNull()
    expect(agentSpec([{ ...row!, state: 'on' }], true)).not.toBeNull()
  })

  it('runs in a private window only when the person allowed it there', () => {
    const [row] = agentRows
    expect(agentSpec([{ ...row!, privateWindows: true }])?.allowedInPrivate).toBe(true)
    expect(agentSpec([{ ...row!, privateWindows: false }])?.allowedInPrivate).toBe(false)
  })
})

describe('checkedHostSpec', () => {
  it('is the host of a page node an install tests: the declared entry over the bundle just pinned, with the network its declaration declares and no reach', () => {
    expect(checkedHostSpec(ORIGIN, node, BUNDLES, HASH)).toEqual({
      principal: testPrincipal(ORIGIN, 'node'),
      origin: ORIGIN,
      declarationId: `node${TEST_HOST_MARK}`,
      kind: 'install-check',
      allowedInPrivate: false,
      background: false,
      egress: true,
      tunnel: false,
      provides: {},
      entryUrl: `${ORIGIN}/node.html`,
      source: { storage: BUNDLES, bundleHash: HASH }
    })
  })

  it('gives a page the network under test as the host of the installed one is given it: when its declaration declares a socket kind of any of the five, and not otherwise', () => {
    const { capabilities: _none, ...bare } = node
    const asked = (capabilities: NonNullable<Integration['capabilities']> | undefined): boolean | undefined => checkedHostSpec(ORIGIN, capabilities === undefined ? bare : { ...node, capabilities }, BUNDLES, HASH)?.egress
    expect(asked({ net: { tcp: { connect: ['a.example:443'] } } })).toBe(true)
    expect(asked({ net: { https: { connect: ['a.example:443'] } } })).toBe(true)
    expect(asked({ net: { tcp: { listen: { local: ['30000-30010'] } } } })).toBe(true)
    expect(asked({ net: { udp: { bind: { network: ['30000-30010'] } } } })).toBe(true)
    expect(asked({ net: { udp: { send: ['a.example:6881'] } } })).toBe(true)
    expect(asked({ fs: {} })).toBe(false)
    expect(asked(undefined)).toBe(false)
  })

  it('agrees with the host an installed integration of the same declaration is started with', () => {
    const installedHost = specOf(rows())
    expect(installedHost?.egress).toBe(true)
    expect(checkedHostSpec(ORIGIN, node, BUNDLES, HASH)?.egress).toBe(installedHost?.egress)
  })

  it('resolves the entry as an installed host does, whatever way it is written, and has none for a node that names no page', () => {
    expect(checkedHostSpec(ORIGIN, { ...node, entry: 'app/./index.html' }, BUNDLES, HASH)?.entryUrl).toBe(`${ORIGIN}/app/index.html`)
    const { entry: _entry, ...bare } = node
    expect(checkedHostSpec(ORIGIN, bare, BUNDLES, HASH)).toBeNull()
  })

  it('has none for an origin or an id that cannot name a host', () => {
    expect(checkedHostSpec('not an origin', node, BUNDLES, HASH)).toBeNull()
    expect(checkedHostSpec(ORIGIN, { ...node, id: 'not an id!' }, BUNDLES, HASH)).toBeNull()
  })
})

describe('checkedHostSpec\'s test principal', () => {
  const testOf = (id: string): ReturnType<typeof checkedHostSpec> => checkedHostSpec(ORIGIN, { ...node, id }, BUNDLES, HASH)

  it('has a principal and a session id of its own, no declaration\'s: the declaration\'s id and the mark no declaration id holds', () => {
    const own = testOf('node')
    expect(own?.kind).toBe('install-check')
    expect(own?.principal).toBe(testPrincipal(ORIGIN, 'node'))
    expect(own?.principal).not.toBe(integrationPrincipal(ORIGIN, 'node'))
    expect(own?.principal).not.toBe(specOf(rows())?.principal)
    expect(own?.declarationId).toBe(`node${TEST_HOST_MARK}`)
    expect(integrationPrincipal(ORIGIN, own?.declarationId ?? '')).toBeNull()
    expect(parsePrincipal(own?.principal ?? '')).toBeNull()
    expect(parseTestPrincipal(own?.principal ?? '')).toEqual({ origin: ORIGIN, declarationId: 'node' })
  })

  it('keeps the whole id of the longest an id may be, and gives two long ids two principals and two sessions', () => {
    const first = `${'a'.repeat(53)}${'b'.repeat(11)}`
    const second = `${'a'.repeat(53)}${'c'.repeat(11)}`
    const long = testOf('a'.repeat(64))
    expect(long?.principal).toBe(testPrincipal(ORIGIN, 'a'.repeat(64)))
    expect(long?.declarationId).toBe(`${'a'.repeat(64)}${TEST_HOST_MARK}`)
    const [one, other] = [testOf(first), testOf(second)]
    expect(one?.principal).not.toBe(other?.principal)
    expect(one?.declarationId).not.toBe(other?.declarationId)
    expect(partitionOfKind('install-check', ORIGIN, one?.declarationId ?? '')).not.toBe(partitionOfKind('install-check', ORIGIN, other?.declarationId ?? ''))
  })

  it('shares no principal and no partition with an installed integration, whatever the installed one is named, the old suffix among them', () => {
    const own = testOf('node')
    const kinds = ['installed', 'on-the-fly', 'install-check'] as const
    for (const declared of ['node', 'node.under-test', 'node-under-test', 'node-test', 'nodetest']) {
      const rival = integrationPrincipal(ORIGIN, declared)
      expect(rival, declared).not.toBe(own?.principal)
      if (declared !== 'node') expect(testOf(declared)?.principal, declared).not.toBe(own?.principal)
      for (const kind of kinds) expect(partitionsOfKind(kind, ORIGIN, declared), `${kind} ${declared}`).not.toContain(partitionOfKind('install-check', ORIGIN, own?.declarationId ?? ''))
    }
    expect(integrationPrincipal(ORIGIN, 'node.under-test')).not.toBe(own?.principal)
  })

  it('is never the principal of a registry row: a declaration whose id is spelled with the mark is refused, and a row that names the test principal anyway starts no host', () => {
    expect(() => seeded(installed({ ...node, id: `node${TEST_HOST_MARK}` } as Integration, 'BTC_NET_0_1'))).toThrow('invalid-principal')
    expect(seeded(installed({ ...node, id: 'node.under-test' } as Integration, 'BTC_NET_0_1'))[0]?.principal).toBe(integrationPrincipal(ORIGIN, 'node.under-test'))
    const tested = testPrincipal(ORIGIN, 'node') ?? ''
    expect(specOf(rows().map((row) => ({ ...row, principal: tested })), { ...grantOf(), principal: tested }, tested)).toBeNull()
  })

  it('has none for an id or an origin that cannot name a host', () => {
    expect(testOf('not an id!')).toBeNull()
    expect(checkedHostSpec('not an origin', node, BUNDLES, HASH)).toBeNull()
  })
})

describe('checkedHostSpec, which has no way to name an installed principal', () => {
  const source: DataGatheringIntegration = { type: 'data-gathering', id: 'source', name: 'Source', records: ['arw'], entry: 'source.html' }
  const wasm: NetworkNodeIntegration = { type: 'network-node', id: 'wasm', name: 'Wasm', codes: ['CALC_0_1@site.example'], hosting: 'component', module: 'node/calc.wasm', hash: HASH }
  const calc = (code: string): readonly string[] => code === 'CALC_0_1@site.example' ? ['add'] : []
  const folder = unpackedOrigin(slugOf('/home/dev/my-names', 'ab'.repeat(32)))

  it('builds the test principal for every kind of host it builds and every origin and id, never the principal an installed integration or the site\'s own copy of it has', () => {
    let built = 0
    for (const origin of [ORIGIN, folder, 'https://other.example']) {
      for (const id of ['node', 'a', 'node.under-test', 'node-test', 'a'.repeat(64)]) {
        for (const declaration of [{ ...node, id }, { ...source, id }, { ...wasm, id }] as const) {
          const spec = checkedHostSpec(origin, declaration, BUNDLES, HASH, calc)
          if (spec === null) continue
          built += 1
          const label = `${origin} ${declaration.type} ${id}`
          expect(spec.kind, label).toBe('install-check')
          expect(parseTestPrincipal(spec.principal), label).toEqual({ origin, declarationId: id })
          expect(parsePrincipal(spec.principal), label).toBeNull()
          expect(spec.principal, label).not.toBe(integrationPrincipal(origin, id))
          expect(spec.declarationId, label).toBe(`${id}${TEST_HOST_MARK}`)
          expect(integrationPrincipal(origin, spec.declarationId), label).toBeNull()
          expect(partitionOfKind('install-check', origin, spec.declarationId), label).not.toBeNull()
          expect(partitionOfKind('install-check', origin, spec.declarationId), label).not.toBe(partitionOfKind('installed', origin, id))
          expect(partitionOfKind('install-check', origin, spec.declarationId), label).not.toBe(partitionOfKind('on-the-fly', origin, id))
        }
      }
    }
    expect(built).toBeGreaterThan(30)
  })

  it('takes no argument that asks for the installed one: a seventh argument is refused by the type and changes nothing', () => {
    // @ts-expect-error a check cannot ask to run under the installed integration's principal, so this fails to compile when a parameter that could comes back
    const asked = checkedHostSpec(ORIGIN, node, BUNDLES, HASH, undefined, undefined, false)
    expect(asked?.principal).toBe(testPrincipal(ORIGIN, 'node'))
    expect(asked?.principal).not.toBe(integrationPrincipal(ORIGIN, 'node'))
    expect(asked?.declarationId).toBe(`node${TEST_HOST_MARK}`)
  })
})

describe('checkedHostSpec for a data source that runs as a page', () => {
  const source: DataGatheringIntegration = { type: 'data-gathering', id: 'source', name: 'Source', records: ['arw'], entry: 'source.html' }
  const registry = createStandardRegistry(OFFICIAL_MODULES as readonly StandardModule[])

  it('is a host with no network that answers the functions of the gather group, never the fetch group the browser answers itself', () => {
    expect(checkedHostSpec(ORIGIN, source, BUNDLES, HASH, functionsAnsweredBy(registry))).toMatchObject({
      principal: testPrincipal(ORIGIN, 'source'),
      declarationId: `source${TEST_HOST_MARK}`,
      kind: 'install-check',
      egress: false,
      provides: { DATA_GATHERING_0_1: ['mount', 'read', 'report'] },
      entryUrl: `${ORIGIN}/source.html`
    })
  })

  it('has none for a source that names no page', () => {
    const { entry: _entry, ...bare } = source
    expect(checkedHostSpec(ORIGIN, bare, BUNDLES, HASH)).toBeNull()
  })
})

describe('hostProvides', () => {
  const registry = {
    groupsFor: () => ['read', 'broadcast', 'core'],
    isCoreAnswered: (_code: string, group: string) => group === 'core',
    functionsFor: (_code: string, groups?: readonly string[]) => (groups ?? []).flatMap((group) => group === 'read' ? ['getBalance'] : group === 'broadcast' ? ['sendRawTransaction'] : ['answeredByCore'])
  }

  it('lists, for each declared code, the functions of its groups except the ones the browser answers itself', () => {
    expect(hostProvides(node, functionsAnsweredBy(registry))).toEqual({ BTC_NET_0_1: ['getBalance', 'sendRawTransaction'] })
  })

  it('lists nothing for a code the browser knows no function of, so the page may provide nothing', () => {
    expect(hostProvides(node, () => [])).toEqual({})
    expect(checkedHostSpec(ORIGIN, node, BUNDLES, HASH)?.provides).toEqual({})
    expect(checkedHostSpec(ORIGIN, node, BUNDLES, HASH, functionsAnsweredBy(registry))?.provides).toEqual({ BTC_NET_0_1: ['getBalance', 'sendRawTransaction'] })
  })

  it('is what an installed page host is given', () => {
    const grants = { get: (asked: string) => (asked === principal ? grantOf() : undefined) }
    const spec = installedHostSpec({ entries: () => rows(), grants } as unknown as Parameters<typeof installedHostSpec>[0], BUNDLES, principal, functionsAnsweredBy(registry), true)
    expect(spec?.provides).toEqual({ BTC_NET_0_1: ['getBalance', 'sendRawTransaction'] })
  })
})

describe('installedHostSpec for a component', () => {
  const CODE = 'CALC_0_1@site.example'
  const calc: Integration = { type: 'crypto', id: 'calc', name: 'Calc', codes: [CODE], hosting: 'component', module: 'logic/calc.wasm', hash: HASH }
  const calcPrincipal = integrationPrincipal(ORIGIN, 'calc')!
  const functions = (code: string): readonly string[] => code === CODE ? ['add', 'multiply'] : []
  const calcSpec = (declaration: Integration = calc, functionsOf = functions): ReturnType<typeof installedHostSpec> => {
    const grant = grantFor(declaration, ORIGIN, { bundleHash: HASH })
    const grants = { get: (asked: string) => (asked === grant.principal ? grant : undefined) }
    return installedHostSpec({ entries: () => seeded(installed(declaration, CODE)), grants } as unknown as Parameters<typeof installedHostSpec>[0], BUNDLES, calcPrincipal, functionsOf, true)
  }

  it('starts a document of the host\'s own, with the module to check and the functions of each code it answers', () => {
    expect(calcSpec()).toEqual({
      principal: calcPrincipal,
      origin: ORIGIN,
      declarationId: 'calc',
      kind: 'installed',
      allowedInPrivate: false,
      background: false,
      egress: false,
      idleMs: SHORT_IDLE_MS,
      tunnel: false,
      entryUrl: `${ORIGIN}/.orivon-integration/component.html`,
      source: { storage: BUNDLES, bundleHash: HASH, component: { module: 'logic/calc.wasm', hash: HASH } },
      component: { glue: `${ORIGIN}/logic/calc.p2/calc.js`, base: `${ORIGIN}/logic/calc.p2/`, egress: false, background: false, codes: { [CODE]: ['add', 'multiply'] } }
    })
  })

  it('has no host when a code of the declaration has no function the browser knows, because there would be nothing to answer', () => {
    expect(calcSpec(calc, () => [])).toBeNull()
  })

  it('has no host for a module that is not a .wasm file of the origin', () => {
    expect(calcSpec({ ...calc, module: 'logic/calc.js' })).toBeNull()
    expect(calcSpec({ ...calc, module: 'https://elsewhere.example/calc.wasm' })).toBeNull()
  })

  it('tells the document to run the background instance only when the host runs in the background', () => {
    const asking: Integration = { ...calc, background: true }
    const withSwitch = (declaration: Integration, on: boolean): ReturnType<typeof installedHostSpec> => {
      const grant = grantFor(declaration, ORIGIN, { bundleHash: HASH, grants: [{ id: BACKGROUND_GRANT_ID, risk: 3, optional: true, on }] })
      const grants = { get: (asked: string) => (asked === grant.principal ? grant : undefined) }
      return installedHostSpec({ entries: () => seeded(installed(declaration, CODE)), grants } as unknown as Parameters<typeof installedHostSpec>[0], BUNDLES, calcPrincipal, functions, true)
    }
    expect(withSwitch(asking, true)?.component?.background).toBe(true)
    expect(withSwitch(asking, true)?.background).toBe(true)
    expect(withSwitch(asking, false)?.component?.background).toBe(false)
    expect(withSwitch(calc, true)?.component?.background).toBe(false)
  })

  it('never takes the egress path: a component is started without the sockets world', () => {
    expect(calcSpec()?.component?.egress).toBe(false)
  })
})

describe('checkedHostSpec for a component', () => {
  const CODE = 'CALC_0_1@site.example'
  const wasm: NetworkNodeIntegration = { type: 'network-node', id: 'wasm', name: 'Wasm', codes: [CODE], hosting: 'component', module: 'node/calc.wasm', hash: HASH }
  const functions = (code: string): readonly string[] => code === CODE ? ['add', 'multiply'] : []

  it('links the libraries it is given, as the component will once it is added', () => {
    const library: Integration = { type: 'library', id: 'lib', name: 'Hash', library: 'lib.hash@0.1.0', module: 'lib/hash.wasm', hash: HASH }
    const spec = checkedHostSpec(ORIGIN, wasm, BUNDLES, HASH, functions, libraryLinks(ORIGIN, [wasm, library]))
    expect(spec?.component?.libraries).toEqual({ 'lib.hash@0.1.0': { glue: `${ORIGIN}/lib/hash.p2/hash.js`, base: `${ORIGIN}/lib/hash.p2/` } })
    expect(spec?.source.component?.libraries).toEqual([{ declared: 'lib.hash@0.1.0', module: 'lib/hash.wasm', hash: HASH }])
  })

  it('is the host document of its own over the bundle just pinned, with no network granted and none asked for, its sockets refused', () => {
    expect(checkedHostSpec(ORIGIN, wasm, BUNDLES, 'c'.repeat(64), functions)).toEqual({
      principal: testPrincipal(ORIGIN, 'wasm'),
      origin: ORIGIN,
      declarationId: `wasm${TEST_HOST_MARK}`,
      kind: 'install-check',
      allowedInPrivate: false,
      background: false,
      egress: false,
      tunnel: false,
      entryUrl: `${ORIGIN}/.orivon-integration/component.html`,
      source: { storage: BUNDLES, bundleHash: 'c'.repeat(64), component: { module: 'node/calc.wasm', hash: HASH } },
      component: { glue: `${ORIGIN}/node/calc.p2/calc.js`, base: `${ORIGIN}/node/calc.p2/`, egress: false, offline: true, background: false, codes: { [CODE]: ['add', 'multiply'] } }
    })
  })

  it('has none when a code it provides has no function the browser knows, a module that is no .wasm of the origin, or no module', () => {
    expect(checkedHostSpec(ORIGIN, wasm, BUNDLES, HASH)).toBeNull()
    expect(checkedHostSpec(ORIGIN, { ...wasm, module: 'node/calc.js' }, BUNDLES, HASH, functions)).toBeNull()
    expect(checkedHostSpec(ORIGIN, { ...wasm, module: 'https://elsewhere.example/calc.wasm' }, BUNDLES, HASH, functions)).toBeNull()
    const { module: _module, ...bare } = wasm
    expect(checkedHostSpec(ORIGIN, bare, BUNDLES, HASH, functions)).toBeNull()
  })

  it('is told no sockets even for a declaration that declares a socket kind, which an installed host of the same node is', () => {
    const reaching = { ...wasm, capabilities: NET }
    expect(checkedHostSpec(ORIGIN, reaching, BUNDLES, HASH, functions)?.component).toMatchObject({ egress: false, offline: true })
    const grant = grantFor(reaching, ORIGIN, { bundleHash: HASH })
    const grants = { get: (asked: string) => (asked === grant.principal ? grant : undefined) }
    const installedSpec = installedHostSpec({ entries: () => seeded(installed(reaching, CODE)), grants } as unknown as Parameters<typeof installedHostSpec>[0], BUNDLES, integrationPrincipal(ORIGIN, 'wasm')!, functions, true)
    expect(installedSpec?.component?.egress).toBe(true)
    expect(installedSpec?.component).not.toHaveProperty('offline')
  })
})
