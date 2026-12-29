import { describe, expect, it } from 'vitest'
import type { AccountIntegration, Integration } from '../../../contracts/index.js'
import { CRYPTO_SEES } from '../door-words.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import { BROAD_RISK, integrationGrantRow } from '../../../standards/risk-table.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { sharingModuleJson } from '../../../standards/tests/module-fixture.js'
import { createLiveRegistry } from '../../standards/live-registry.js'
import { createStandardsService } from '../../standards/standards-service.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { buildInstallPlan, checkDeclaration, privateRefusal } from '../install-plan.js'
import { pageHostedContentRecords } from '../install-refusals.js'
import { keywordDetail } from '../planned-grants.js'
import type { InstallPlan } from '../install-plan.js'
import { ROOT, SHA, manifestRead, planDeps, providerTable, standardsWith, withUses } from './plan-support.js'
import { ORIGIN, nodeDeclaration, resolverDeclaration } from './support.js'

const score: Integration = { type: 'web3-score', id: 'score', name: 'Site score', address: 'ipfs://bafy' }
const search: Integration = { type: 'search', id: 'search', name: 'Search', url: 'https://s.example/?q=%s' }
const catalogue: Integration = { type: 'catalogue', id: 'cat', name: 'Catalogue', feed: 'https://feed.example/a.json' }
const standard: Integration = { type: 'standard', id: 'std', name: 'Std', code: 'TRADE_0_1@site.example', module: 'std.json', hash: SHA }
const pageNode: Integration = { ...nodeDeclaration('page', ['BTC_NET_0_1']), entry: 'node.html' }
const componentNode: Integration = { ...nodeDeclaration('wasm', ['BTC_NET_0_1']), hosting: 'component', module: 'node.wasm', hash: SHA }
const gatheringComponent: Integration = { type: 'data-gathering', id: 'gather', name: 'Gather', records: ['arw'], hosting: 'component', module: 'gather.wasm', hash: SHA }

async function planOf (integrations: readonly Integration[] | undefined, ids?: readonly string[]): Promise<InstallPlan> {
  const result = await buildInstallPlan(planDeps(manifestRead(integrations)).deps, { hintedUrl: ORIGIN, ids })
  if (!result.ok) throw new Error(result.refusal.words)
  return result.plan
}

describe('the plan of a site that offers integrations', () => {
  it('has an item for each declaration, with its hash, principal and one row for each key', async () => {
    const plan = await planOf([score, search, standard])
    expect(plan.origin).toBe(ORIGIN)
    expect(plan.items.map((item) => item.declaration.id)).toEqual(['score', 'search', 'std'])
    const [first] = plan.items
    expect(first?.id).toBe(`${ORIGIN}#score`)
    expect(first?.principal).toBe(`integration:${ORIGIN}#score`)
    expect(first?.declarationHash).toBe(declarationHashOf(score))
    expect(first?.entries).toEqual([{ builtIn: false, origin: ORIGIN, declaration: score, declarationHash: declarationHashOf(score), key: 'web3-score', installedAt: 77 }])
    expect(plan.items.every((item) => item.refusals.length === 0)).toBe(true)
  })

  it('has a row for each code, namespace, record type or scheme a declaration lists', async () => {
    const plan = await planOf([nodeDeclaration('n', ['BTC_NET_0_1', 'BTC_PRICE_0_1']), resolverDeclaration('r', ['.sol', '.bonk'])])
    expect(plan.items.map((item) => item.entries.map((entry) => entry.key))).toEqual([['BTC_NET_0_1', 'BTC_PRICE_0_1'], ['.sol', '.bonk']])
  })

  it('plans only the declarations asked for', async () => {
    const plan = await planOf([score, search, catalogue], ['cat', 'score'])
    expect(plan.items.map((item) => item.declaration.id)).toEqual(['score', 'cat'])
  })

  describe('a registry that holds as many rows as Orivon keeps', () => {
    const roomFor = (room: number, records = 1024) => ({ integrations: { entries: () => [], privateSession: false, holdsUnreadable: () => false, holdsUnreadableId: () => false, holdsPastCapId: () => false, roomForRows: () => room, roomForRecords: () => records, blockedFiles: () => [], noteBlocked: () => undefined, revocationFor: () => undefined } })
    const refusalsOf = async (room: number, integrations: readonly Integration[], records = 1024) => {
      const result = await buildInstallPlan(planDeps(manifestRead(integrations), roomFor(room, records)).deps, { hintedUrl: ORIGIN })
      if (!result.ok) throw new Error(result.refusal.words)
      return result.plan.items.map((item) => item.refusals.map((refusal) => refusal.code))
    }

    it('refuses the items past the room left, in the order of the plan, with the words that say why', async () => {
      expect(await refusalsOf(1, [score, search, catalogue])).toEqual([[], ['too-many-rows'], ['too-many-rows']])
      expect(await refusalsOf(2, [score, search, catalogue])).toEqual([[], [], ['too-many-rows']])
      expect(await refusalsOf(3, [score, search, catalogue])).toEqual([[], [], []])
      const result = await buildInstallPlan(planDeps(manifestRead([search]), roomFor(0)).deps, { hintedUrl: ORIGIN })
      expect(result.ok && result.plan.items[0]?.refusals[0]?.words).toBe('This browser holds as many integrations as Orivon keeps, so it does not add Search.')
    })

    it('refuses the items past the records grants.json has room for, which each item needs one of, beside the rows', async () => {
      expect(await refusalsOf(10, [score, search, catalogue], 1)).toEqual([[], ['too-many-rows'], ['too-many-rows']])
      expect(await refusalsOf(10, [score, search, catalogue], 0)).toEqual([['too-many-rows'], ['too-many-rows'], ['too-many-rows']])
      expect(await refusalsOf(10, [score, search, catalogue], 3)).toEqual([[], [], []])
    })

    it('takes a component and the library it links together or neither, whichever the manifest lists first', async () => {
      const library: Integration = { type: 'library', id: 'hash', name: 'Hash', library: 'lib.hash@0.1.0', module: 'hash.wasm', hash: SHA }
      const component: Integration = { ...componentNode, id: 'digest' }
      expect(await refusalsOf(1, [component, library])).toEqual([['too-many-rows'], ['too-many-rows']])
      expect(await refusalsOf(1, [library, component])).toEqual([['too-many-rows'], ['too-many-rows']])
      expect(await refusalsOf(2, [component, library])).toEqual([[], []])
      expect(await refusalsOf(2, [component, library, score])).toEqual([[], [], ['too-many-rows']])
    })
  })

  describe('a registry that holds some of what a site offers already', () => {
    const roomFor = (room: number, records: number, entries: readonly never[]) => ({ integrations: { entries: () => entries, privateSession: false, holdsUnreadable: () => false, holdsUnreadableId: () => false, holdsPastCapId: () => false, roomForRows: () => room, roomForRecords: () => records, blockedFiles: () => [], noteBlocked: () => undefined, revocationFor: () => undefined } })
    const refusalsOf = async (room: number, records: number, integrations: readonly Integration[], entries: readonly never[]) => {
      const result = await buildInstallPlan(planDeps(manifestRead(integrations), roomFor(room, records, entries)).deps, { hintedUrl: ORIGIN })
      if (!result.ok) throw new Error(result.refusal.words)
      return result.plan.items.map((item) => item.refusals.map((refusal) => refusal.code))
    }
    const heldScore = [{ id: `${ORIGIN}#score`, builtIn: false, origin: ORIGIN, type: 'web3-score', declaration: score }] as unknown as readonly never[]
    const library: Integration = { type: 'library', id: 'hash', name: 'Hash', library: 'lib.hash@0.1.0', module: 'hash.wasm', hash: SHA }
    const component: Integration = { ...componentNode, id: 'digest' }
    const heldLibrary = [{ id: `${ORIGIN}#hash`, builtIn: false, origin: ORIGIN, type: 'library', declaration: library }] as unknown as readonly never[]

    it('needs no room for an item it holds, which the add leaves out: the rows the others need are all it asks', async () => {
      expect(await refusalsOf(1, 1024, [score, search], heldScore)).toEqual([[], []])
      expect(await refusalsOf(0, 1024, [score, search], heldScore)).toEqual([[], ['too-many-rows']])
    })

    it('needs no record for an item it holds either', async () => {
      expect(await refusalsOf(1024, 1, [score, search], heldScore)).toEqual([[], []])
      expect(await refusalsOf(1024, 0, [score, search], heldScore)).toEqual([[], ['too-many-rows']])
    })

    it('does not refuse a library it holds because the component beside it does not fit, nor a component it holds for the library', async () => {
      expect(await refusalsOf(0, 1024, [library, component], heldLibrary)).toEqual([[], ['too-many-rows']])
      const heldComponent = [{ id: `${ORIGIN}#digest`, builtIn: false, origin: ORIGIN, type: 'network-node', declaration: component }] as unknown as readonly never[]
      expect(await refusalsOf(0, 1024, [library, component], heldComponent)).toEqual([['too-many-rows'], []])
    })
  })

  describe('a component added on its own', () => {
    const library: Integration = { type: 'library', id: 'hash', name: 'Hash', library: 'lib.hash@0.1.0', module: 'hash.wasm', hash: SHA }
    const component: Integration = { ...componentNode, id: 'digest' }
    const held = (id: string) => ({ id: `${ORIGIN}#${id}`, builtIn: false, origin: ORIGIN, type: 'library', declaration: { ...library, id } }) as never

    it('brings the libraries its site declares that the registry does not hold', async () => {
      const plan = await planOf([library, component, score], ['digest'])
      expect(plan.items.map((item) => item.declaration.id)).toEqual(['hash', 'digest'])
      expect(plan.items[0]?.refusals).toEqual([])
    })

    it('leaves out a library the registry holds, which a second add would refuse', async () => {
      const result = await buildInstallPlan(planDeps(manifestRead([library, component]), { integrations: { entries: () => [held('hash')], privateSession: false, holdsUnreadable: () => false, holdsUnreadableId: () => false, holdsPastCapId: () => false, roomForRows: () => 1024, roomForRecords: () => 1024, blockedFiles: () => [], noteBlocked: () => undefined, revocationFor: () => undefined } }).deps, { hintedUrl: ORIGIN, ids: ['digest'] })
      if (!result.ok) throw new Error(result.refusal.words)
      expect(result.plan.items.map((item) => item.declaration.id)).toEqual(['digest'])
    })

    it('adds no library for something that is not a component', async () => {
      const plan = await planOf([library, score], ['score'])
      expect(plan.items.map((item) => item.declaration.id)).toEqual(['score'])
    })
  })

  it('lists the grant of the type from the risk table, mandatory, and background as an optional one', async () => {
    const plan = await planOf([score, { ...search, background: true }])
    expect(plan.items[0]?.grants).toEqual([{ id: 'web3-score', ...integrationGrantRow('web3-score'), optional: false }])
    expect(plan.items[1]?.grants).toEqual([
      { id: 'search', ...integrationGrantRow('search'), optional: false },
      { id: 'background', risk: 6, words: 'Runs while the browser runs', optional: true }
    ])
  })

  describe('the grant to use USB devices', () => {
    const descriptor = { algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/44\'/60\'/0\'/0/{0-*}'], held: 'device' }, context: { chain: 'ethereum', maxPayloadSize: 4096 } } as AccountIntegration['descriptors'][number]
    const account = (hid?: readonly { readonly vendorId: number }[]): Integration => ({ type: 'account', id: 'ledger', name: 'Ledger', descriptors: [descriptor], ...(hid === undefined ? {} : { capabilities: { devices: { hid } } }) })
    const grantsOf = async (declaration: Integration): Promise<InstallPlan['items'][number]['grants']> => (await planOf([declaration])).items[0]?.grants ?? []

    it('is a row of the device kind beside the Account\'s, when the declaration lists filters', async () => {
      const grants = await grantsOf(account([{ vendorId: 0x2c97 }]))
      expect(grants.map((grant) => [grant.id, grant.optional])).toEqual([['account', false], ['capability:devices.hid', false]])
      expect(grants[1]).toMatchObject({ words: 'Use USB devices that match: Ledger (vendor 2c97)', risk: BROAD_RISK, capability: 'devices.hid', detail: expect.stringContaining('You pick the device when the Account asks') })
    })

    it('is not asked of an Account that declares no devices, nor of a type that is not an Account', async () => {
      expect((await grantsOf(account())).map((grant) => grant.id)).toEqual(['account'])
      expect((await grantsOf(search)).map((grant) => grant.id)).toEqual(['search'])
    })
  })

  describe('the grant to share resources', () => {
    const sharing = { ...sharingModuleJson(), profiles: { READONLY: ['read'] } } as unknown as StandardModule
    const grantsOf = async (declaration: Integration): Promise<InstallPlan['items'][number]['grants']> => {
      const result = await buildInstallPlan(planDeps(manifestRead([declaration]), { standards: standardsWith([sharing]) }).deps, { hintedUrl: ORIGIN })
      if (!result.ok) throw new Error(result.refusal.words)
      return result.plan.items[0]?.grants ?? []
    }

    it('is its own fixed line beside the type\'s when a code the node answers defines the group share, at the floor of its section', async () => {
      expect(await grantsOf(nodeDeclaration('seed', ['SEED_NET_0_1@seeds.eth']))).toEqual([
        { id: 'network-node', ...integrationGrantRow('network-node'), optional: false },
        { id: 'share', risk: 4, words: 'Shares your bandwidth and storage with the network', optional: false }
      ])
    })

    it('is asked once for a node that answers several such codes, at the highest risk among them', async () => {
      const second = { ...sharingModuleJson('SEED_PIN_0_1@seeds.eth'), groups: { ...sharingModuleJson().groups, share: { ...sharingModuleJson().groups.share, risk: 7 } } } as unknown as StandardModule
      const result = await buildInstallPlan(planDeps(manifestRead([nodeDeclaration('seed', ['SEED_NET_0_1@seeds.eth', 'SEED_PIN_0_1@seeds.eth'])]), { standards: standardsWith([sharing, second]) }).deps, { hintedUrl: ORIGIN })
      expect(result.ok && result.plan.items[0]?.grants.filter((grant) => grant.id === 'share')).toEqual([{ id: 'share', risk: 7, words: 'Shares your bandwidth and storage with the network', optional: false }])
    })

    it('is not asked of a node whose profile leaves the group out, of a code without the group, or of a type that is not a network node', async () => {
      expect((await grantsOf(nodeDeclaration('seed', ['SEED_NET_0_1_READONLY@seeds.eth']))).map((grant) => grant.id)).toEqual(['network-node'])
      expect((await grantsOf(nodeDeclaration('plain', ['BTC_NET_0_1']))).map((grant) => grant.id)).toEqual(['network-node'])
      expect((await grantsOf(search)).map((grant) => grant.id)).toEqual(['search'])
    })
  })

  it('carries the root the declarations were read at, and the manifest read there', async () => {
    const plan = await planOf([score])
    expect(plan.root).toBe(ROOT)
    expect(plan.read.canonicalOrigin).toBe(ORIGIN)
    expect(plan.read.content).toBe(plan.root)
  })

  it('carries the site\'s score as a consent surface reads it', async () => {
    expect((await planOf([score])).score).toEqual({ level: undefined, badge: { level: 3 } })
    const failing = planDeps(manifestRead([score]), { softeningFor: async () => { throw new Error('no shield') } })
    const result = await buildInstallPlan(failing.deps, { hintedUrl: ORIGIN })
    expect(result.ok && result.plan.score).toEqual({ level: undefined, badge: undefined })
  })
})

describe('the declarations that need files at run time', () => {
  it('lists the paths of a page, a component with the glue beside its module, a runner and a panel, and nothing for a declaration that runs from itself', async () => {
    const plan = await planOf([
      { ...score, panel: 'panel.html' },
      { type: 'network-node', id: 'page', name: 'Page', codes: ['BTC_NET_0_1'], entry: 'node.html', runner: 'runner.html' },
      { ...nodeDeclaration('wasm', ['BTC_PRICE_0_1']), hosting: 'component', module: 'node.wasm', hash: SHA },
      search
    ])
    expect(plan.items.map((item) => item.files)).toEqual([['panel.html'], ['node.html', 'runner.html'], ['node.wasm', 'node.p2/node.js'], []])
  })

  it('lists the module file of a standard, which the browser reads once at install and again when it starts', async () => {
    const plan = await planOf([standard, { ...standard, id: 'second', code: 'TRADE_0_2@site.example', module: 'second.json', panel: 'panel.html' }])
    expect(plan.items.map((item) => item.files)).toEqual([['std.json'], ['second.json', 'panel.html']])
    expect(plan.needsBundle).toBe(true)
  })

  it('asks for the bundle only when an item that can be installed needs a file', async () => {
    expect((await planOf([{ ...score, panel: 'panel.html' }])).needsBundle).toBe(true)
    expect((await planOf([score, search])).needsBundle).toBe(false)
    expect((await planOf([componentNode])).needsBundle).toBe(true)
    expect((await planOf([gatheringComponent])).needsBundle).toBe(false)
    expect((await planOf([pageNode])).needsBundle).toBe(true)
  })
})

describe('the uses a declaration lists', () => {
  const providers = providerTable({ id: 'helios', name: 'Helios', where: 'this computer', codes: ['ETH_NET_0_1'], call: async () => null })

  it('has a row for each, with the groups the person would grant and who answers it now', async () => {
    const declaration = withUses(search, { code: 'ETH_NET_0_1_READONLY', optional: true }, 'IPFS_0_1')
    const result = await buildInstallPlan(planDeps(manifestRead([declaration]), { standards: standardsWith(undefined, providers) }).deps, { hintedUrl: ORIGIN })
    const uses = result.ok ? result.plan.items[0]?.uses : undefined
    expect(uses?.map((use) => [use.code, use.optional, use.groups.map((group) => group.id)])).toEqual([
      ['ETH_NET_0_1_READONLY', true, ['read']],
      ['IPFS_0_1', false, ['read', 'store']]
    ])
    expect(uses?.[0]?.answeredBy).toEqual([{ id: 'helios', name: 'Helios', where: 'this computer' }])
    expect(uses?.[1]?.answeredBy).toEqual([])
    expect(uses?.[0]?.groups[0]).toMatchObject({ section: 'read', risk: 2, reach: 'free' })
  })

  it('reads them from the standards service of the process, the person\'s order included', async () => {
    const service = createStandardsService({ registry: createLiveRegistry() })
    service.providers.add({ id: 'dallas', name: 'Dallas node', where: 'a server', codes: ['ETH_NET_0_1'], call: async () => null })
    service.providers.add({ id: 'helios', name: 'Helios', where: 'this computer', codes: ['ETH_NET_0_1'], call: async () => null })
    service.providers.order('ETH_NET_0_1', ['helios', 'dallas'])
    const result = await buildInstallPlan(planDeps(manifestRead([withUses(search, 'ETH_NET_0_1_READONLY')]), { standards: service }).deps, { hintedUrl: ORIGIN })
    expect(result.ok && result.plan.items[0]?.uses[0]?.answeredBy.map((answerer) => answerer.id)).toEqual(['helios', 'dallas'])
  })

  it('names only the providers that answer a group of the use, so a node declared for sending is not named for a read', async () => {
    const providers = providerTable(
      { id: 'sender', name: 'Sender', where: 'a server', codes: ['ETH_NET_0_1'], groups: { ETH_NET_0_1: ['broadcast'] }, call: async () => null },
      { id: 'helios', name: 'Helios', where: 'this computer', codes: ['ETH_NET_0_1'], call: async () => null }
    )
    const result = await buildInstallPlan(planDeps(manifestRead([withUses(search, 'ETH_NET_0_1_READONLY')]), { standards: standardsWith(undefined, providers) }).deps, { hintedUrl: ORIGIN })
    expect(result.ok && result.plan.items[0]?.uses[0]?.answeredBy.map((answerer) => answerer.id)).toEqual(['helios'])
  })

  it('names the browser as the answerer of a code the browser answers itself', async () => {
    const providers = providerTable({ id: 'browser', name: 'Orivon', where: 'this computer', codes: ['CRYPTO_ACCESS_0_1'], call: async () => null }, { id: 'other', name: 'Other', where: 'a server', codes: ['CRYPTO_ACCESS_0_1'], call: async () => null })
    const result = await buildInstallPlan(planDeps(manifestRead([withUses(search, 'CRYPTO_ACCESS_0_1')]), { standards: standardsWith(undefined, providers) }).deps, { hintedUrl: ORIGIN })
    expect(result.ok && result.plan.items[0]?.uses[0]?.answeredBy.map((answerer) => answerer.id)).toEqual(['browser'])
  })

  it('has no groups for a code nobody defines, and says so', async () => {
    const plan = await planOf([withUses(search, 'UNHEARD_0_1@site.example')])
    expect(plan.items[0]?.uses[0]).toMatchObject({ defined: false, official: false, groups: [], answeredBy: [] })
  })

  it('names what a logic integration can send out, and nothing for a read that stays with its provider', async () => {
    const payment: Integration = withUses({ type: 'payment', id: 'p', name: 'P', legs: ['swap:ETH>USDC'] }, 'ETH_NET_0_1_READONLY', 'IPFS_0_1', 'NAMES_0_1', 'BTC_NET_0_1')
    const plan = await planOf([payment])
    expect(plan.items[0]?.uses.map((use) => use.flags)).toEqual([
      [],
      ['Can send what it sees out through IPFS reads', 'Can send data out through IPFS (add)'],
      ['Can send what it sees out through name lookups'],
      ['Can send data out through Bitcoin (broadcast)']
    ])
  })

  it('names nothing for the types that act as a site does, whatever they call', async () => {
    const plan = await planOf([withUses(search, 'NAMES_0_1', 'IPFS_0_1')])
    expect(plan.items[0]?.uses.map((use) => use.flags)).toEqual([[], []])
  })
})

describe('the refusals on an item', () => {
  it('sit on the item that earns them, and leave the others installable', async () => {
    const plan = await planOf([score, gatheringComponent, withUses(search, 'XMR_0_1')])
    expect(plan.items.map((item) => item.refusals.map((refusal) => refusal.code))).toEqual([[], ['not-runnable'], []])
  })

  it('lets a network node in whether it runs as a page or as a component, and keeps out one hosted as data', async () => {
    const plan = await planOf([pageNode, componentNode, { ...pageNode, id: 'other', hosting: 'page' }, { ...componentNode, id: 'fed', hosting: 'data' }])
    expect(plan.items.map((item) => item.refusals.map((refusal) => refusal.code))).toEqual([[], [], [], ['not-runnable']])
    expect(plan.items[3]?.refusals[0]?.words).toBe('This version of Orivon cannot run network node integrations yet.')
  })

  it('keeps out a data gatherer that runs as a component, which provides no code to test, with the words of the gate', async () => {
    const plan = await planOf([gatheringComponent])
    expect(plan.items[0]?.refusals.map((refusal) => refusal.code)).toEqual(['not-runnable'])
    expect(plan.items[0]?.refusals[0]?.words).toBe('This version of Orivon cannot run data gathering integrations yet.')
  })

  it('refuses a network node that runs as a page and names no page, whatever a test build skips', async () => {
    const bare = nodeDeclaration('bare', ['BTC_NET_0_1'])
    const refusals = async (over: { skipRunnableGate?: boolean }): Promise<string[]> => {
      const result = await buildInstallPlan(planDeps(manifestRead([bare]), over).deps, { hintedUrl: ORIGIN })
      if (!result.ok) throw new Error(result.refusal.words)
      return result.plan.items.flatMap((item) => item.refusals.map((refusal) => refusal.code))
    }
    expect(await refusals({})).toEqual(['no-page'])
    expect(await refusals({ skipRunnableGate: true })).toEqual(['no-page'])
    const words = (await planOf([bare])).items[0]?.refusals[0]?.words
    expect(words).toBe('BARE names no page to run, so it cannot be added.')
  })

  it('leaves out the check that this build can run the hosting when a test build asks, and no other', async () => {
    const page = gatheringComponent
    const refusals = async (over: { skipRunnableGate?: boolean }): Promise<string[]> => {
      const result = await buildInstallPlan(planDeps(manifestRead([page, withUses({ ...score, id: 'asking' }, 'WEB3_SCORE_0_1')]), over).deps, { hintedUrl: ORIGIN })
      if (!result.ok) throw new Error(result.refusal.words)
      return result.plan.items.flatMap((item) => item.refusals.map((refusal) => refusal.code))
    }
    expect(await refusals({})).toEqual(['not-runnable', 'cycle'])
    expect(await refusals({ skipRunnableGate: true })).toEqual(['cycle'])
  })

  describe('of a data-gathering integration', () => {
    const gatherer = (over: Record<string, unknown> = {}): Integration => ({ type: 'data-gathering', id: 'arw', name: 'Arweave', records: ['arw'], ...over }) as Integration
    const codes = async (declaration: Integration): Promise<string[]> => (await planOf([declaration])).items.flatMap((item) => item.refusals.map((refusal) => refusal.code))

    it('lets one that runs as a page be installed, since the install runs its page and puts the module\'s vectors to it', async () => {
      expect(await codes(gatherer({ entry: 'source.html' }))).toEqual([])
    })

    it('refuses one that is a page and names none, and not one that asks a server', async () => {
      expect(await codes(gatherer({ hosting: 'page' }))).toEqual(['no-page'])
      expect(await codes(gatherer({ hosting: 'page', endpoint: 'https://store.example' }))).toEqual([])
    })

    it('refuses a page that gathers IPFS or Swarm content, which the host could not check, and lets a server or an arw page through', async () => {
      expect(await codes(gatherer({ id: 'ipfs', records: ['ipfs'], entry: 'source.html' }))).toEqual(['not-runnable'])
      expect(await codes(gatherer({ id: 'both', records: ['arw', 'bzz'], entry: 'source.html' }))).toEqual(['not-runnable'])
      expect(await codes(gatherer({ id: 'ipfs', records: ['ipfs'], hosting: 'page', endpoint: 'https://store.example' }))).toEqual([])
      expect(await codes(gatherer({ entry: 'source.html' }))).toEqual([])
    })

    it('says in the same words which records a page may not gather: the ones only a block-hashing reader checks, by their names', () => {
      expect(pageHostedContentRecords('Example').words).toBe('Example gathers IPFS or Swarm content from a page, and Orivon checks that content itself: it can add only a source that serves it from an address, or one that gathers Arweave or magnet records.')
    })

    it('refuses a server named for a record type whose reader reads it from this computer alone, in words that say why, and lets one a reader asks of servers through', () => {
      const reader = (record: string, over: Record<string, unknown> = {}): IntegrationEntry => ({ declaration: { type: 'protocol', id: 'reader', name: 'Reader', schemes: ['rdr'], loadRows: [{ record }], ...over } } as unknown as IntegrationEntry)
      const check = (source: Integration, entries: readonly IntegrationEntry[]) => checkDeclaration(source, { origin: ORIGIN, entries, standards: standardsWith(), revocationFor: () => undefined })
      const served = gatherer({ id: 'far', name: 'Example Far', records: ['arw', 'zed'], hosting: 'page', endpoint: 'https://far.example' })
      expect(check(served, [reader('zed')]).map((refusal) => [refusal.code, refusal.words])).toEqual([['not-runnable', 'Example Far names a server to read from. This build reads that content only from the node on this computer, so this server is never asked. It cannot add this source.']])
      expect(check(served, [reader('zed', { readsEndpoints: ['zed'] })])).toEqual([])
      expect(check(served, [reader('yak')])).toEqual([])
      expect(check(gatherer({ id: 'far', records: ['zed'], entry: 'source.html' }), [reader('zed')]).map((refusal) => refusal.code)).not.toContain('not-runnable')
      expect(check(served, [])).toEqual([])
    })

    it('still refuses one that runs as a component, with the words every unrunnable hosting has', async () => {
      const plan = await planOf([gatherer({ hosting: 'component', module: 'source.wasm', hash: SHA })])
      expect(plan.items[0]?.refusals.map((refusal) => refusal.code)).toEqual(['not-runnable'])
      expect(plan.items[0]?.refusals[0]?.words).toBe('This version of Orivon cannot run data gathering integrations yet.')
    })
  })

  it('refuses a score provider that asks for scores, and not the provider beside it', async () => {
    const asking = withUses({ ...score, id: 'asking' }, 'WEB3_SCORE_0_1')
    const plan = await planOf([asking, { ...score, id: 'plain' }])
    expect(plan.items.map((item) => item.refusals.map((refusal) => refusal.code))).toEqual([['cycle'], []])
  })

  it('refuses an item when the site\'s address cannot name a publisher', async () => {
    const result = await buildInstallPlan(planDeps(manifestRead([score], 'not an origin')).deps, { hintedUrl: ORIGIN })
    expect(result.ok && result.plan.items[0]?.refusals.map((refusal) => refusal.code)).toEqual(['unsafe-origin'])
    expect(result.ok && result.plan.items[0]?.principal).toBeNull()
  })
})

describe('a name resolver', () => {
  const codesOf = async (declaration: Integration, over: { skipRunnableGate?: boolean } = {}): Promise<string[]> => {
    const result = await buildInstallPlan(planDeps(manifestRead([declaration]), over).deps, { hintedUrl: ORIGIN })
    if (!result.ok) throw new Error(result.refusal.words)
    return result.plan.items.flatMap((item) => item.refusals.map((refusal) => refusal.code))
  }

  it('is runnable hosted as a page or as a component, and in no other way', async () => {
    expect(await codesOf(resolverDeclaration('r', ['.sol']))).toEqual([])
    expect(await codesOf({ ...resolverDeclaration('r', ['.sol']), hosting: 'page', entry: 'r.html' })).toEqual([])
    expect(await codesOf({ ...resolverDeclaration('r', ['.sol']), hosting: 'component', module: 'r.wasm' })).toEqual([])
    expect(await codesOf({ ...resolverDeclaration('r', ['.sol']), hosting: 'data' })).toEqual(['not-runnable'])
  })

  it.each(['.localhost', '.orivon', '.local', '.localdomain', '.arpa', '.lan', '.home', '.corp', '.mail', '.intranet', '.private'])('is refused the namespace %s, which the network or Orivon already uses', async (namespace) => {
    expect(await codesOf(resolverDeclaration('r', [namespace]))).toEqual(['reserved-namespace'])
  })

  it.each(['.uk', '.bl', '.eu', '.aa', '.xk', '.zz'])('is refused the two-letter namespace %s, which ISO 3166-1 assigns or reserves', async (namespace) => {
    expect(await codesOf(resolverDeclaration('r', [namespace]))).toEqual(['reserved-namespace'])
  })

  it.each(['.com', '.org', '.dev', '.xyz', '*'])('may claim the namespace %s, which the internet\'s DNS answers, and its row is installed', async (namespace) => {
    const plan = await planOf([resolverDeclaration('r', [namespace])])
    expect(plan.items[0]?.refusals).toEqual([])
    expect(plan.items[0]?.entries.map((entry) => entry.key)).toEqual([namespace])
  })

  it('may claim a two-letter namespace no country has, and its row is installed', async () => {
    const plan = await planOf([resolverDeclaration('r', ['.ox'])])
    expect(plan.items[0]?.refusals).toEqual([])
    expect(plan.items[0]?.entries.map((entry) => entry.key)).toEqual(['.ox'])
  })

  it('is refused for one reserved namespace among several, and the words name that one', async () => {
    const result = await buildInstallPlan(planDeps(manifestRead([resolverDeclaration('r', ['.sol', '.localhost', '.bonk'])])).deps, { hintedUrl: ORIGIN })
    const refusals = result.ok ? result.plan.items[0]?.refusals ?? [] : []
    expect(refusals.map((refusal) => refusal.code)).toEqual(['reserved-namespace'])
    expect(refusals[0]?.words).toContain('.localhost')
    expect(refusals[0]?.words).not.toContain('.sol')
  })

  it.each(['.123', '.0', '.a-', '.-a', '.a--', '.1a'])('is refused the namespace %s, which Orivon cannot route', async (namespace) => {
    expect(await codesOf(resolverDeclaration('r', [namespace]))).toEqual(['unroutable-namespace'])
  })

  it('may claim a namespace a built-in already serves, which its row lands below', async () => {
    const plan = await planOf([resolverDeclaration('r', ['.eth'])])
    expect(plan.items[0]?.refusals).toEqual([])
    expect(plan.items[0]?.entries.map((entry) => entry.key)).toEqual(['.eth'])
  })

  it('shows in the words of its grant that a node can be made to contact a server a name\'s contract chooses, and that it can send a name to a server it chooses when it lists NAMES_0_3', async () => {
    const wordsOf = async (declaration: Integration): Promise<string[]> => (await planOf([declaration])).items[0]?.grants.map((grant) => grant.words) ?? []
    const resolver = resolverDeclaration('r', ['.sol'])
    const follows = "can make a node contact a server a name's contract chooses"
    expect(await wordsOf(resolver)).toEqual([`${integrationGrantRow('name-resolution').words}, and ${follows}`])
    expect(await wordsOf({ ...resolver, codes: ['NAMES_0_1'] } as Integration)).toEqual([`${integrationGrantRow('name-resolution').words}, and ${follows}`])
    expect(await wordsOf({ ...resolver, codes: ['NAMES_0_3'] } as Integration)).toEqual([`Looks up the records of names, ${follows}, and can send a name to a server it chooses`])
    expect(await wordsOf({ ...resolver, codes: ['NAMES_0_1', 'NAMES_0_3'] } as Integration)).toEqual([`Looks up the records of names, ${follows}, and can send a name to a server it chooses`])
  })

  it('is installable when it lists NAMES_0_2, and its plan keeps the declaration that says so', async () => {
    const declaration = { ...resolverDeclaration('r', ['.sol']), codes: ['NAMES_0_2'] } as Integration
    const item = (await planOf([declaration])).items[0]
    expect(item?.refusals).toEqual([])
    expect(item?.declaration).toEqual(declaration)
    expect(item?.entries.map((entry) => entry.key)).toEqual(['.sol'])
  })

  it('is asked for its grant under the id of its type whichever codes it lists, so the grants held for a resolver keep matching', async () => {
    const grants = (await planOf([{ ...resolverDeclaration('r', ['.sol']), codes: ['NAMES_0_3'] } as Integration])).items[0]?.grants ?? []
    expect(grants.map((grant) => [grant.id, grant.optional])).toEqual([['name-resolution', false]])
  })

  it('is checked for its namespaces on the fly and at an update as it is at an install', () => {
    const { deps } = planDeps(manifestRead(undefined))
    const context = { origin: ORIGIN, entries: [], standards: deps.standards, revocationFor: () => undefined }
    expect(checkDeclaration(resolverDeclaration('r', ['.sol', '.localhost']), context).map((refusal) => refusal.code)).toEqual(['reserved-namespace'])
  })
})

describe('what stops a plan before any item', () => {
  it('is a site that offers nothing, one that is not an app, one that cannot be read, and an integration it does not offer', async () => {
    const stops = async (read: Parameters<typeof planDeps>[0], ids?: readonly string[]): Promise<string | undefined> => {
      const result = await buildInstallPlan(planDeps(read).deps, { hintedUrl: ORIGIN, ids })
      return result.ok ? undefined : result.refusal.code
    }
    expect(await stops(manifestRead(undefined))).toBe('no-integrations')
    expect(await stops({ kind: 'website' })).toBe('no-integrations')
    expect(await stops({ kind: 'unread', reason: 'the name did not resolve' })).toBe('unreadable')
    expect(await stops(manifestRead([score]), ['score', 'missing'])).toBe('unknown-integration')
  })
})

describe('the words that stop a plan', () => {
  const wordsOf = async (read: Parameters<typeof planDeps>[0], hintedUrl: string, ids?: readonly string[]): Promise<string | undefined> => {
    const result = await buildInstallPlan(planDeps(read).deps, { hintedUrl, ids })
    return result.ok ? undefined : result.refusal.words
  }

  it('name the site by its origin, with no slash after it, in every line, whichever form the address was typed in', async () => {
    expect(await wordsOf({ kind: 'website' }, 'https://plain.eth/')).toBe('https://plain.eth does not offer any integrations.')
    expect(await wordsOf(manifestRead(undefined), 'https://plain.eth/')).toBe(ORIGIN + ' does not offer any integrations.')
    expect(await wordsOf({ kind: 'unread', reason: 'the name did not resolve' }, 'https://noint.eth/')).toBe('Orivon could not read what https://noint.eth offers: the name did not resolve')
    expect(await wordsOf({ kind: 'unread', reason: 'the name did not resolve' }, 'https://noint.eth/some/page?x=1')).toBe('Orivon could not read what https://noint.eth offers: the name did not resolve')
    expect(await wordsOf(manifestRead([score]), ORIGIN + '/', ['missing'])).toBe(ORIGIN + ' does not offer an integration called missing.')
  })

  it('say of a site whose address cannot name a publisher that it cannot offer integrations, with its origin in the same form', async () => {
    const result = await buildInstallPlan(planDeps(manifestRead([score], 'not an origin')).deps, { hintedUrl: ORIGIN + '/' })
    expect(result.ok && result.plan.items[0]?.refusals.map((refusal) => refusal.words)).toEqual(['not an origin cannot offer integrations: its address cannot name a publisher.'])
  })

  it('keep the address as it was given when it names no origin at all', async () => {
    expect(await wordsOf({ kind: 'website' }, 'ipfs://bafy')).toBe('ipfs://bafy does not offer any integrations.')
  })
})

describe('a private window', () => {
  it('refuses an install before anything is read, in the words the person is told', async () => {
    const { deps, reads } = planDeps(manifestRead([score]), { integrations: { entries: () => [], privateSession: true, holdsUnreadable: () => false, holdsUnreadableId: () => false, holdsPastCapId: () => false, roomForRows: () => 1024, roomForRecords: () => 1024, blockedFiles: () => [], noteBlocked: () => undefined, revocationFor: () => undefined } })
    const result = await buildInstallPlan(deps, { hintedUrl: ORIGIN })
    expect(result).toEqual({ ok: false, refusal: { code: 'private-window', words: 'Integrations cannot be added in a private window. Add them in a normal window.' } })
    expect(reads).toEqual([])
  })

  it('is refused by the one check every entry point makes first', () => {
    expect(privateRefusal({ privateSession: true })?.code).toBe('private-window')
    expect(privateRefusal({ privateSession: false })).toBeNull()
  })

  it('does not stop the checks of one declaration, so use on the fly runs them in a private window', () => {
    expect(checkDeclaration(score, { origin: ORIGIN, entries: [], standards: standardsWith(), revocationFor: () => undefined })).toEqual([])
  })

  it('plans the same site in a normal window', async () => {
    const { deps, reads } = planDeps(manifestRead([score]))
    expect((await buildInstallPlan(deps, { hintedUrl: `${ORIGIN}/page` })).ok).toBe(true)
    expect(reads).toEqual([`${ORIGIN}/page`])
  })
})

describe('an Account', () => {
  const keys = (held: 'here' | 'device' | 'elsewhere', transport?: string): AccountIntegration['descriptors'][number] =>
    ({ algorithm: { mode: 'hd-wallet', scheme: 'secp256k1-ecdsa', capabilities: ['sign'] }, key: { keyList: ['m/{*}'], held, ...(transport === undefined ? {} : { transport }) }, context: { maxPayloadSize: 4096 } }) as AccountIntegration['descriptors'][number]
  const account = (descriptors: AccountIntegration['descriptors'], uses: readonly string[] = [], extra: Record<string, unknown> = {}): Integration =>
    withUses({ type: 'account', id: 'acct', name: 'Test account', descriptors, ...extra } as Integration, ...uses)
  const refusalsOf = async (declaration: Integration, others: readonly Integration[] = []): Promise<string[]> =>
    (await planOf([declaration, ...others], ['acct', ...others.map((other) => other.id)])).items.find((item) => item.declaration.id === 'acct')?.refusals.map((refusal) => refusal.code) ?? []
  const wordsOf = async (declaration: Integration): Promise<string[]> => (await planOf([declaration])).items[0]?.refusals.map((refusal) => refusal.words) ?? []

  it('is runnable as a page, which keeps its keys on this computer or on a device and uses no code', async () => {
    expect(await refusalsOf(account([keys('here')]))).toEqual([])
    expect(await refusalsOf(account([keys('device')]))).toEqual([])
  })

  it('is refused any use of a code while it keeps its keys here or on a device', async () => {
    expect(await refusalsOf(account([keys('here')], ['BTC_NET_0_1']))).toContain('account-reach')
    expect(await refusalsOf(account([keys('device')], ['NAMES_0_1']))).toContain('account-reach')
    expect(await wordsOf(account([keys('here')], ['BTC_NET_0_1']))).toContain('An Account that keeps its keys on this computer or on a device reaches no network and uses no code.')
  })

  it('is accepted keeping its keys elsewhere with the one transport they name as its only use', async () => {
    expect(await refusalsOf(account([keys('elsewhere', 'BTC_NET_0_1')], ['BTC_NET_0_1']))).toEqual([])
    expect(await refusalsOf(account([keys('elsewhere', 'BTC_NET_0_1'), keys('elsewhere', 'BTC_NET_0_1')], ['BTC_NET_0_1']))).toEqual([])
  })

  it('is refused a second code beside its transport, with the words that name the transport', async () => {
    const declaration = account([keys('elsewhere', 'BTC_NET_0_1')], ['BTC_NET_0_1', 'ETH_NET_0_1_READONLY'])
    expect(await refusalsOf(declaration)).toContain('account-reach')
    expect(await wordsOf(declaration)).toContain('An Account may reach only the one transport its keys need (BTC_NET_0_1).')
  })

  it('is refused a use of a code that is not its transport, and a transport it does not use', async () => {
    expect(await wordsOf(account([keys('elsewhere', 'BTC_NET_0_1')], ['ETH_NET_0_1_READONLY']))).toContain('An Account may reach only the one transport its keys need (BTC_NET_0_1).')
    expect(await wordsOf(account([keys('elsewhere', 'BTC_NET_0_1')], []))).toContain('An Account may reach only the one transport its keys need (BTC_NET_0_1).')
  })

  it('is refused keys of different places in one declaration, however its uses read', async () => {
    expect(await refusalsOf(account([keys('here'), keys('elsewhere', 'BTC_NET_0_1')], ['BTC_NET_0_1']))).toContain('account-reach')
    expect(await refusalsOf(account([keys('here'), keys('elsewhere', 'BTC_NET_0_1')]))).toContain('account-reach')
  })

  it('is refused descriptors that name two transports, and a transport that is not a network code', async () => {
    expect(await refusalsOf(account([keys('elsewhere', 'BTC_NET_0_1'), keys('elsewhere', 'ETH_NET_0_1')], ['BTC_NET_0_1']))).toContain('account-reach')
    expect(await wordsOf(account([keys('elsewhere', 'NAMES_0_1')], ['NAMES_0_1']))).toContain('NAMES_0_1, the transport this Account reaches its keys through, is not a network code this browser knows.')
  })

  it('is refused USB devices beside keys held anywhere but on the device, so no Account has both a device and a network', async () => {
    const hid = [{ vendorId: 0x2c97 }]
    const standardOf: Integration = { type: 'standard', id: 'std', name: 'Std', code: 'NOSTR_NET_0_1@site.example', module: 'std.json', hash: SHA }
    const reaching = account([keys('elsewhere', 'NOSTR_NET_0_1@site.example')], ['NOSTR_NET_0_1@site.example'], { capabilities: { devices: { hid } } })
    expect(await refusalsOf(reaching, [standardOf])).toContain('account-reach')
    expect(await wordsOf(account([keys('elsewhere', 'BTC_NET_0_1')], ['BTC_NET_0_1'], { capabilities: { devices: { hid } } }))).toContain('An Account that uses USB devices keeps every key on the device and reaches no network.')
    expect(await refusalsOf(account([keys('here')], [], { capabilities: { devices: { hid } } }))).toContain('account-reach')
    expect(await refusalsOf(account([keys('device'), keys('elsewhere', 'BTC_NET_0_1')], ['BTC_NET_0_1'], { capabilities: { devices: { hid } } }))).toContain('account-reach')
  })

  it('is accepted with USB devices when every key is on the device and it uses no code, and refused any use of a code', async () => {
    const hid = [{ vendorId: 0x2c97 }]
    expect(await refusalsOf(account([keys('device')], [], { capabilities: { devices: { hid } } }))).toEqual([])
    expect(await refusalsOf(account([keys('device')], ['BTC_NET_0_1'], { capabilities: { devices: { hid } } }))).toContain('account-reach')
  })

  it('may name a transport the same site installs beside it', async () => {
    const standardOf: Integration = { type: 'standard', id: 'std', name: 'Std', code: 'NOSTR_NET_0_1@site.example', module: 'std.json', hash: SHA }
    expect(await refusalsOf(account([keys('elsewhere', 'NOSTR_NET_0_1@site.example')], ['NOSTR_NET_0_1@site.example']), [standardOf])).toEqual([])
  })

  it('asks for a severe grant whose line says the browser cannot stop it signing, and names no transport when it keeps its keys here', async () => {
    const item = (await planOf([account([keys('here')])])).items[0]
    expect(item?.grants).toEqual([{ id: 'account', ...integrationGrantRow('account'), optional: false, detail: 'Orivon cannot stop an Account from signing without asking.' }])
    expect(item?.grants[0]?.risk).toBe(10)
  })
})

describe('a search engine', () => {
  const engine = (extra: Record<string, unknown> = {}): Integration => ({ type: 'search', id: 'engine', name: 'Engine', url: 'https://s.example/?q=%s', ...extra }) as Integration

  it('names the keyword it declares in its grant, and that another engine holding the word keeps it', async () => {
    const [grant] = (await planOf([engine({ keyword: 'eng' })])).items[0]?.grants ?? []
    expect(grant).toEqual({ id: 'search', ...integrationGrantRow('search'), optional: false, detail: keywordDetail('Engine', 'eng') })
    expect(grant?.detail).toContain('"eng"')
    expect(grant?.detail).toContain('while no other engine holds that word')
  })

  it('has no line under its grant when it declares no keyword', async () => {
    const [grant] = (await planOf([engine()])).items[0]?.grants ?? []
    expect(grant).not.toHaveProperty('detail')
  })

  it('is planned at an address of a scheme other than https: whether the scheme is served is asked when it is searched, and the address is judged at the install check', async () => {
    for (const url of ['ipfs://engine.eth/#/search?q=%s', 'unclaimed://engine/?q=%s']) {
      const plan = await planOf([engine({ url })])
      expect(plan.items[0]?.refusals, url).toEqual([])
    }
  })
})

describe('a payment facilitator', () => {
  const payment = (legs: readonly string[], uses: readonly string[] = [], extra: Record<string, unknown> = {}): Integration =>
    withUses({ type: 'payment', id: 'pay', name: 'Test Swap', legs, ...extra } as Integration, ...uses)
  const refusalsOf = async (declaration: Integration, others: readonly Integration[] = []): Promise<string[]> =>
    (await planOf([declaration, ...others], ['pay', ...others.map((other) => other.id)])).items.find((item) => item.declaration.id === 'pay')?.refusals.map((refusal) => refusal.code) ?? []
  const wordsOf = async (declaration: Integration): Promise<string[]> => (await planOf([declaration])).items[0]?.refusals.map((refusal) => refusal.words) ?? []

  it('is runnable as a page that declares routes this build can carry out, and uses only codes that read', async () => {
    expect(await refusalsOf(payment(['swap:ETH>USDC', 'bridge:DAI>USDC'], ['ETH_NET_0_1_READONLY']))).toEqual([])
  })

  it('is refused a route it cannot say in the words the sheet shows, a mechanism the browser does not carry out and an asset it does not know', async () => {
    expect(await wordsOf(payment(['ETH>USDC']))).toEqual(['The route ETH>USDC is not written as mechanism:FROM>TO, for example swap:ETH>USDC.'])
    expect(await wordsOf(payment(['transfer:ETH>USDC']))).toEqual(['This version of Orivon can carry out swaps, atomic swaps, bridges and invoice payments for a third party, so it cannot offer transfer:ETH>USDC.'])
    expect(await wordsOf(payment(['atomic-swap:BTC>XMR']))).toEqual(['This version of Orivon can pay from a coin or token it knows, into one of those or an invoice, so it cannot offer atomic-swap:BTC>XMR.'])
    expect(await wordsOf(payment(['swap:ETH>ETH']))).toEqual(['The route swap:ETH>ETH starts and ends in the same asset.'])
    expect(await wordsOf(payment(['swap:USDC>USDC']))).toEqual(['The route swap:USDC>USDC starts and ends in the same asset.'])
    expect(await wordsOf(payment([]))).toEqual(['A payment integration names no route, so it has nothing to offer.'])
    expect(await refusalsOf(payment(['swap:ETH>USDC', 'swap:BTC>XMR']))).toEqual(['payment-route'])
    expect(await refusalsOf(payment(['swap:ETH>USDC', 'swap:BTC>ETH', 'lightning:BTC>LN']))).toEqual([])
  })

  it('is refused every code that reaches the person\'s keys or payments', async () => {
    expect(await refusalsOf(payment(['swap:ETH>USDC'], ['ETH_0_1']))).toContain('egress-keys')
    expect(await wordsOf(payment(['swap:ETH>USDC'], ['BTC_0_1']))).toContain('A payment cannot use your keys or payments (BTC_0_1).')
  })

  it('may use the node its own site defines beside it, and no other code the browser has no definition of', async () => {
    const standardOf: Integration = { type: 'standard', id: 'std', name: 'Std', code: 'TESTSWAP_NET_0_1@site.example', module: 'std.json', hash: SHA }
    expect(await refusalsOf(payment(['swap:ETH>USDC'], ['TESTSWAP_NET_0_1@site.example']), [standardOf])).toEqual([])
    expect(await refusalsOf(payment(['swap:ETH>USDC'], ['TESTSWAP_NET_0_1@site.example']))).toContain('unknown-reach')
  })

  it('asks for one grant that names the routes and carries the payment type\'s risk', async () => {
    const item = (await planOf([payment(['swap:ETH>USDC', 'swap:DAI>USDC'])])).items[0]
    expect(item?.grants).toEqual([{ id: 'payment', risk: 6, words: 'Offers payment routes: swap ETH to USDC, swap DAI to USDC', optional: false }])
  })
})

describe('a Crypto and an Address list', () => {
  const crypto = (codes: readonly string[] = ['NOSTR_0_1'], extra: Record<string, unknown> = {}): Integration => ({ type: 'crypto', id: 'test-nostr', name: 'Test Nostr', codes, entry: 'crypto.html', ...extra } as Integration)
  const list = (codes: readonly string[] = ['ETH_0_1']): Integration => ({ type: 'address-list', id: 'my-list', name: 'My accounts', codes, entry: 'list.html' } as Integration)
  const pageless = (declaration: Integration, extra: Record<string, unknown> = {}): Integration => {
    const { entry: _entry, ...rest } = declaration as Integration & { entry?: string }
    return { ...rest, ...extra } as unknown as Integration
  }
  const itemOf = async (declaration: Integration): Promise<InstallPlan['items'][number]> => {
    const item = (await planOf([declaration])).items[0]
    if (item === undefined) throw new Error('no item')
    return item
  }

  it('are runnable as a page or a Worker, and never as a component; a list as data too, which a Crypto is not', async () => {
    const paths = [{ code: 'ETH_0_1', pathTemplate: 'm/44\'/60\'/0\'/0/{i}' }]
    for (const runs of [crypto(), list(), { ...crypto(), hosting: 'worker' }, { ...list(), hosting: 'worker' }, pageless(list(), { hosting: 'data', paths })]) expect((await itemOf(runs as Integration)).refusals).toEqual([])
    for (const refused of [pageless(crypto(), { hosting: 'component', module: 'c.wasm', hash: SHA }), pageless(list(), { hosting: 'component', module: 'c.wasm', hash: SHA }), pageless(crypto(), { hosting: 'data' })]) {
      expect((await itemOf(refused)).refusals.map((refusal) => refusal.code)).toContain('not-runnable')
    }
  })

  it('name the page they run when they name none', async () => {
    expect((await itemOf(pageless(crypto()))).refusals.map((refusal) => refusal.code)).toEqual(['no-page'])
    expect((await itemOf(pageless(list()))).refusals.map((refusal) => refusal.code)).toEqual(['no-page'])
  })

  it('refuse a coin the build cannot hold them to', async () => {
    expect((await itemOf(crypto(['XMR_0_1']))).refusals.map((refusal) => refusal.code)).toEqual(['wallet-coin'])
    expect((await itemOf(crypto(['BTC_0_1']))).refusals).toEqual([])
    expect((await itemOf(list(['XMR_0_1']))).refusals.map((refusal) => refusal.code)).toEqual(['wallet-coin'])
  })

  it('ask a Crypto for what it answers for every site, at the Crypto\'s own level, and a list for the addresses it chooses', async () => {
    const item = await itemOf(crypto(['ETH_0_1', 'NOSTR_0_1']))
    expect(item.grants).toEqual([{ id: 'crypto', risk: BROAD_RISK, words: 'Answers ETH_0_1 and NOSTR_0_1 for every site: builds what your account signs, and writes what you read about it', optional: false, own: true, detail: CRYPTO_SEES }])
    const door = { title: 'Coin', methods: ['request'], failure: 'throws', asks: ['connect'], declined: { code: 1, message: 'No.' }, absent: { code: 2, message: 'No.' } }
    const found = await itemOf({ ...crypto(['NOSTR_0_1']), page: [{ ...door, name: 'nostr' }, { ...door, name: 'CoinProviders.Coin' }] } as unknown as Integration)
    expect(found.grants[0]?.detail).toBe('Sites find it as window.nostr.\nSites find it as window.CoinProviders.Coin.\nIt sees which sites use this coin, and can tell a site you connect what it knows.')
    expect((await itemOf(list())).grants).toEqual([{ id: 'address-list', ...integrationGrantRow('address-list'), optional: false }])
  })
})
