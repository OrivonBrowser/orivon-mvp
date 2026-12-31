import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import type { AccountIntegration, Integration } from '../../../contracts/index.js'
import type { ConformanceInvoke } from '../../../standards/conformance.js'
import { conformanceStandIn } from '../../dev/dev-integration-calls.js'
import type { NodeHosting, StartedNode } from '../node-hosting.js'
import { ORIGIN, TRADE, createRig, modelNodes, scoreDeclaration, searchDeclaration, standardDeclaration, tradeFile } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { pngOf } from './icon-fixtures.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import { buildInstallPlan } from '../install-plan.js'
import { createInstallRunner } from '../install-runner.js'
import { installedOf, planUpdate } from '../update-plan.js'
import type { UpdatePlan } from '../update-plan.js'
import { describeUpdate, promptItemsOf, updateFits } from '../update-prompt.js'

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

/** The declarations installed, then the update the site's next version would be. */
async function planned (installedAs: Parameters<typeof createRig>[0], next: Parameters<Rig['serve']>[0]): Promise<{ made: Rig, update: UpdatePlan }> {
  const made = createRig(installedAs)
  rigs.push(made)
  const installed = await made.runner.install({ hintedUrl: ORIGIN })
  expect(installed, JSON.stringify(installed)).toMatchObject({ outcome: 'installed' })
  made.serve(next)
  const read = await buildInstallPlan({ ...made.deps, skipRunnableGate: true }, { hintedUrl: ORIGIN })
  if (!read.ok) throw new Error(read.refusal.words)
  return { made, update: planUpdate(made.deps, installedOf(made.integrations.entries(), ORIGIN), read.plan) }
}

const kinds = (update: UpdatePlan): Record<string, string> => Object.fromEntries(update.items.map((item) => [item.id.split('#')[1], item.kind]))

const descriptor = { algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/44\'/60\'/0\'/0/{0-*}'], held: 'device' }, context: { chain: 'ethereum', maxPayloadSize: 4096 } } as AccountIntegration['descriptors'][number]
const account = (hid: readonly { readonly vendorId: number }[] | undefined, descriptors: AccountIntegration['descriptors'] = [descriptor], camera?: true): AccountIntegration => ({ type: 'account', id: 'ledger', name: 'Ledger', entry: 'account.html', descriptors, ...(hid === undefined && camera === undefined ? {} : { capabilities: { ...(hid === undefined ? {} : { devices: { hid } }), ...(camera === undefined ? {} : { media: { camera } }) } }) })
// The Account is started like any page, and answers its tests the way a stand-in for the host does.
const updateOf = async (installedAs: Integration, next: Integration, page = 'account.html', hosts?: NodeHosting): Promise<UpdatePlan> => {
  const made = createRig({ site: { integrations: [installedAs], files: { [page]: '<!doctype html><title>page</title>' } } })
  rigs.push(made)
  const nodes: NodeHosting = hosts ?? {
    start: async (request): Promise<StartedNode> => ({ ok: true, invokeFor: (code) => conformanceStandIn(made.registry.view)(request.declaration, code) as ConformanceInvoke, end: async () => {} })
  }
  const installed = await createInstallRunner({ ...made.deps, nodes, skipRunnableGate: true }).install({ hintedUrl: ORIGIN })
  expect(installed, JSON.stringify(installed)).toMatchObject({ outcome: 'installed' })
  made.serve({ integrations: [next] })
  const read = await buildInstallPlan({ ...made.deps, skipRunnableGate: true }, { hintedUrl: ORIGIN })
  if (!read.ok) throw new Error(read.refusal.words)
  return planUpdate(made.deps, installedOf(made.integrations.entries(), ORIGIN), read.plan)
}

describe('what the next version of a site would do to what is installed', () => {
  it('names each installed integration by how its declaration moved, against what was accepted', async () => {
    const { update } = await planned(
      { site: { integrations: [scoreDeclaration(), searchDeclaration(), { ...searchDeclaration(), id: 'gone', name: 'Gone' }, { ...searchDeclaration(), id: 'kind', name: 'Kind' }] } },
      { integrations: [scoreDeclaration(), searchDeclaration({ background: true }), { ...scoreDeclaration(), id: 'kind', name: 'Kind' }] }
    )
    expect(kinds(update)).toEqual({ score: 'same', search: 'widened', gone: 'removed', kind: 'type-changed' })
    expect(update.asks).toBe(true)
  })

  it('refuses an update that would move the files an integration the site dropped runs from, and not one that runs from none', async () => {
    const trade = tradeFile()
    const dropped = await planned(
      { site: { integrations: [standardDeclaration(trade), searchDeclaration()], files: { 'trade.json': trade } } },
      { integrations: [searchDeclaration({ background: true })], files: { 'trade.json': trade } }
    )
    expect(kinds(dropped.update)).toEqual({ trade: 'removed', search: 'widened' })
    expect(dropped.update.refusals.map((refusal) => refusal.code)).toEqual(['dropped-integration'])
    expect(dropped.update.refusals[0]?.words).toContain('Trade')
    const filesFree = await planned({ site: { integrations: [scoreDeclaration(), searchDeclaration()] } }, { integrations: [scoreDeclaration()] })
    expect(kinds(filesFree.update)).toEqual({ score: 'same', search: 'removed' })
    expect(filesFree.update.refusals).toEqual([])
  })

  it('reads a new icon, a dropped icon and a changed icon as a move that asks nothing, and does not hold back a site that dropped an integration which ran from nothing but its icon', async () => {
    const png = (shade: number): Uint8Array => pngOf(16, 16, [shade, 90, 200])
    const changed = await planned(
      { site: { integrations: [searchDeclaration({ icon: 'a.png' })], files: { 'a.png': png(10) } } },
      { integrations: [searchDeclaration({ icon: 'b.png' })], files: { 'b.png': png(20) } }
    )
    expect(kinds(changed.update)).toEqual({ search: 'moved' })
    expect(changed.update.asks).toBe(false)
    const dropped = await planned({ site: { integrations: [searchDeclaration({ icon: 'a.png' })], files: { 'a.png': png(10) } } }, { integrations: [searchDeclaration()], files: {} })
    expect(kinds(dropped.update)).toEqual({ search: 'moved' })
    expect(dropped.update.asks).toBe(false)
    const gone = await planned({ site: { integrations: [scoreDeclaration(), searchDeclaration({ icon: 'a.png' })], files: { 'a.png': png(10) } } }, { integrations: [scoreDeclaration()], files: {} })
    expect(kinds(gone.update)).toEqual({ score: 'same', search: 'removed' })
    expect(gone.update.refusals).toEqual([])
  })

  it('does not refuse an update because the site stopped declaring a library', async () => {
    const wasm = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00])
    const library = { type: 'library', id: 'add', name: 'Shared adder', library: 'lib.add@1.0.0', module: 'lib/add.wasm', hash: createHash('sha256').update(wasm).digest('hex') } as unknown as Integration
    const { update } = await planned(
      { site: { integrations: [searchDeclaration(), library], files: { 'lib/add.wasm': wasm } } },
      { integrations: [searchDeclaration({ background: true })], files: { 'lib/add.wasm': wasm } }
    )
    expect(kinds(update)).toEqual({ search: 'widened', add: 'removed' })
    expect(update.refusals).toEqual([])
  })

  it('does not ask for a rename or a narrower declaration', async () => {
    const { update } = await planned({ site: { integrations: [searchDeclaration({ background: true })] } }, { integrations: [searchDeclaration({ name: 'Renamed' })] })
    expect(kinds(update)).toEqual({ search: 'moved' })
    expect(update.asks).toBe(false)
  })

  it('compares with the declaration accepted, whatever an earlier version of the site declared', async () => {
    const made = createRig({ site: { integrations: [searchDeclaration()] } })
    rigs.push(made)
    await made.runner.install({ hintedUrl: ORIGIN })
    made.serve({ integrations: [searchDeclaration({ background: true })], version: '2.0.0' })
    made.serve({ integrations: [searchDeclaration({ background: true, name: 'Renamed' })], version: '3.0.0' })
    const read = await buildInstallPlan({ ...made.deps, skipRunnableGate: true }, { hintedUrl: ORIGIN })
    if (!read.ok) throw new Error('unreadable')
    const update = planUpdate(made.deps, installedOf(made.integrations.entries(), ORIGIN), read.plan)
    expect(update.items[0]).toMatchObject({ kind: 'widened', widening: { background: true } })
  })

  it('lists as new only the grant and the codes that were not accepted', async () => {
    const { update } = await planned(
      { site: { integrations: [searchDeclaration({ uses: [{ code: 'ETH_NET_0_1_READONLY', why: 'To read.' }] })] } },
      { integrations: [searchDeclaration({ background: true, uses: [{ code: 'ETH_NET_0_1_READONLY', why: 'To read.' }, { code: 'IPFS_0_1', why: 'To keep.' }] })] }
    )
    const [item] = update.items
    expect(item?.grants.map((grant) => grant.id)).toEqual(['background'])
    expect(item?.uses.map((use) => use.code)).toEqual(['IPFS_0_1'])
  })

  it('lists the USB grant as new when an update adds a device filter, and only then', async () => {
    const widened = await updateOf(account([{ vendorId: 0x2c97 }]), account([{ vendorId: 0x2c97 }, { vendorId: 0x1209 }]))
    expect(widened.items[0]).toMatchObject({ kind: 'widened', widening: { capabilities: ['devices.hid'] } })
    expect(widened.items[0]?.grants.map((grant) => grant.id)).toEqual(['update-keys', 'capability:devices.hid'])
    expect(widened.items[0]?.facts).toEqual(['It now lists a device filter it did not list before'])
    const keys = await updateOf(account(undefined), account(undefined, [descriptor, { ...descriptor, key: { ...descriptor.key, keyList: ['m/44\'/60\'/0\'/1/{0-*}'] } }]))
    expect(keys.items[0]).toMatchObject({ kind: 'widened', widening: { keys: true } })
    expect(keys.items[0]?.facts).toEqual(['It now holds keys it did not hold before'])
    // The code that holds the keys is replaced whatever else the version asks for, so the row saying so comes first.
    expect(keys.items[0]?.grants.map((grant) => grant.id)).toEqual(['update-keys'])
    const narrowed = await updateOf(account([{ vendorId: 0x2c97 }, { vendorId: 0x1209 }]), account([{ vendorId: 0x2c97 }]))
    // An Account's update asks in the one row of a declaration that holds keys, and never again for a device filter the person already accepted.
    expect(narrowed.items[0]?.grants.map((grant) => grant.id)).toEqual(['update-keys'])
  })

  it('says what changed in a program the person allowed, and lists its commands again', async () => {
    const node = (args: readonly string[] | undefined): Integration => ({ type: 'network-node', id: 'ledger', name: 'Model', codes: ['LLM_0_1'], entry: 'account.html', ...(args === undefined ? {} : { capabilities: { native: { programs: [{ name: 'tool', title: 'Tool', file: 'tool', commands: { run: args } }] } } }) })
    const update = async (was: readonly string[] | undefined, now: readonly string[]): Promise<UpdatePlan> => await updateOf(node(was), node(now), 'account.html', modelNodes)
    const other = await update(['--serve'], ['--listen', 'any'])
    expect(other.items[0]).toMatchObject({ kind: 'widened', widening: { capabilities: ['native.run'] } })
    expect(other.items[0]?.facts).toEqual(['Its program tool has changed: the commands it is started with'])
    expect(other.items[0]?.grants.map((grant) => [grant.id, grant.detail?.split('\n').at(-1)])).toEqual([['capability:native.run', 'tool --listen "any"']])
    expect((await update(undefined, ['--serve'])).items[0]?.facts).toEqual(['It now runs tool, a program it did not run before'])
    expect((await update(['--serve'], ['--serve'])).items[0]).toMatchObject({ kind: 'same', facts: [] })
  })

  it('lists the camera grant as new when an update starts declaring the camera, and drops its row when it stops', async () => {
    const widened = await updateOf(account(undefined, [descriptor]), account(undefined, [descriptor], true))
    expect(widened.items[0]).toMatchObject({ kind: 'widened', widening: { capabilities: ['media.camera'] } })
    expect(widened.items[0]?.grants.map((grant) => grant.id)).toEqual(['update-keys', 'capability:media.camera'])
    expect(widened.items[0]?.facts).toEqual(['It now asks for the camera'])
    const both = await updateOf(account(undefined, [descriptor], true), account([{ vendorId: 0x2c97 }], [descriptor], true))
    expect(both.items[0]?.grants.map((grant) => grant.id)).toEqual(['update-keys', 'capability:devices.hid'])
    const dropped = await updateOf(account(undefined, [descriptor], true), account(undefined, [descriptor]))
    expect(dropped.items[0]?.grants.map((grant) => grant.id)).toEqual(['update-keys'])
  })

  it('lists the grant to answer the browser\'s own calls as new when an update adds a code only the browser calls, and only then', async () => {
    const node = (...codes: string[]): Integration => ({ type: 'network-node', id: 'node', name: 'Node', entry: 'node.html', codes })
    const widened = await updateOf(node('BTC_NET_0_1'), node('BTC_NET_0_1', 'SEPOLIA_NET_0_1'), 'node.html')
    expect(widened.items[0]).toMatchObject({ kind: 'widened', widening: { provides: ['SEPOLIA_NET_0_1'] } })
    expect(widened.items[0]?.grants.map((grant) => grant.id)).toEqual(['browser-calls'])
    expect(widened.asks).toBe(true)
    const another = await updateOf(node('SEPOLIA_NET_0_1'), node('SEPOLIA_NET_0_1', 'HOODI_NET_0_1'), 'node.html')
    expect(another.items[0]?.grants.map((grant) => grant.id)).toEqual(['browser-calls'])
    const plain = await updateOf(node('SEPOLIA_NET_0_1'), node('SEPOLIA_NET_0_1', 'BTC_NET_0_1'), 'node.html')
    expect(plain.items[0]).toMatchObject({ kind: 'widened', widening: { provides: ['BTC_NET_0_1'] } })
    expect(plain.items[0]?.grants).toEqual([])
    const narrowed = await updateOf(node('SEPOLIA_NET_0_1', 'BTC_NET_0_1'), node('BTC_NET_0_1'), 'node.html')
    expect(narrowed.items[0]?.grants).toEqual([])
  })

  it('lists a code that was optional and is now required', async () => {
    const { update } = await planned(
      { site: { integrations: [searchDeclaration({ uses: [{ code: 'IPFS_0_1', optional: true, why: 'To keep.' }] })] } },
      { integrations: [searchDeclaration({ uses: [{ code: 'IPFS_0_1', why: 'To keep.' }] })] }
    )
    expect(update.items[0]?.uses.map((use) => use.code)).toEqual(['IPFS_0_1'])
  })

  it('lists everything of an integration that is another type now', async () => {
    const { update } = await planned(
      { site: { integrations: [scoreDeclaration()] } },
      { integrations: [{ ...searchDeclaration({ background: true, uses: [{ code: 'IPFS_0_1', why: 'To keep.' }] }), id: 'score' }] }
    )
    const [item] = update.items
    expect(item?.kind).toBe('type-changed')
    expect(item?.grants.map((grant) => grant.id)).toEqual(['search', 'background'])
    expect(item?.uses.map((use) => use.code)).toEqual(['IPFS_0_1'])
    expect(item?.facts).toEqual(['Its type changes from Web3 Score to search'])
  })

  it('says in words what else a version brings, which the rows do not show', async () => {
    const { update } = await planned(
      { site: { integrations: [scoreDeclaration()] } },
      { integrations: [scoreDeclaration({ address: 'https://other-score.example' })] }
    )
    expect(update.items[0]?.facts).toEqual(['It now reaches an address it did not reach before'])
    expect(update.asks).toBe(true)
  })

  it('says a standard defined another way, and that the sites that hold it will be asked again', async () => {
    const first = tradeFile()
    const second = JSON.stringify({ ...JSON.parse(first) as object, title: 'Changed' })
    const { update } = await planned(
      { site: { integrations: [standardDeclaration(first)], files: { 'trade.json': first } } },
      { integrations: [standardDeclaration(second)], files: { 'trade.json': second } }
    )
    expect(update.items[0]).toMatchObject({ kind: 'widened', widening: { definition: true } })
    expect(update.items[0]?.facts[0]).toBe(`It now defines ${TRADE} another way, so sites that hold it will be asked again`)
  })

  it('names every scheme a version of a protocol newly serves, in full, and no scheme it served already', async () => {
    const protocol = (...schemes: string[]): Integration => ({ type: 'protocol', id: 'net', name: 'Net', schemes, entry: 'p.html' })
    const made = createRig({ site: { integrations: [protocol('aa', 'bb', 'cc', 'dd', 'hidden', 'tg', 'zoommtg', 'lastone')], files: { 'p.html': '<!doctype html>' } } })
    rigs.push(made)
    const held = protocol('aa')
    const principal = integrationPrincipal(ORIGIN, 'net')
    if (principal === null) throw new Error('no principal')
    const read = await buildInstallPlan({ ...made.deps, skipRunnableGate: true }, { hintedUrl: ORIGIN })
    if (!read.ok) throw new Error(read.refusal.words)
    const update = planUpdate(made.deps, [{ id: `${ORIGIN}#net`, principal, declaration: held, declarationHash: declarationHashOf(held) }], read.plan)
    expect(update.items[0]?.kind).toBe('widened')
    expect(update.items[0]?.facts).toEqual(['It now serves the pages of bb://, cc://, dd://, hidden://, tg://, zoommtg://, lastone:// addresses in your browser'])
  })

  it('refuses a version whose declaration fails an install check', async () => {
    const trade = tradeFile()
    const official = JSON.stringify({ ...JSON.parse(trade) as object, code: 'IPFS_0_1' })
    const { update } = await planned(
      { site: { integrations: [standardDeclaration(trade)], files: { 'trade.json': trade } } },
      { integrations: [standardDeclaration(official, { code: 'IPFS_0_1' })], files: { 'trade.json': official } }
    )
    expect(update.items[0]).toMatchObject({ kind: 'widened' })
    expect(update.refusals.length).toBeGreaterThan(0)
  })

  it('does not run the gate on what this build can run again for a declaration that moved no further', async () => {
    const { update } = await planned({ site: { integrations: [searchDeclaration()] } }, { integrations: [searchDeclaration({ background: true })] })
    expect(update.refusals).toEqual([])
  })

  it('stands for a version by its content root, or, with none, by what it declares', async () => {
    const { update } = await planned({ site: { integrations: [searchDeclaration()] } }, { integrations: [searchDeclaration({ background: true })] })
    expect(update.offeredKey).toMatch(/^[0-9a-f]{64}$/)
    const again = await planned({ site: { integrations: [searchDeclaration()] } }, { integrations: [searchDeclaration({ background: true })] })
    expect(again.update.offeredKey).toBe(update.offeredKey)
    const other = await planned({ site: { integrations: [searchDeclaration()] } }, { integrations: [searchDeclaration({ background: true, name: 'Other' })] })
    expect(other.update.offeredKey).not.toBe(update.offeredKey)
  })
})

describe('the question for an update', () => {
  it('lists only what is new, under the integration it belongs to', async () => {
    const { made, update } = await planned(
      { site: { integrations: [scoreDeclaration(), searchDeclaration()] } },
      { integrations: [scoreDeclaration({ address: 'https://other-score.example' }), searchDeclaration({ background: true })] }
    )
    const items = promptItemsOf(made.deps.standards, update)
    expect(updateFits(items)).toBe(true)
    const content = describeUpdate({ origin: ORIGIN, score: { level: undefined, badge: undefined }, items, asks: true })
    expect(content.question.title).toBe(`Update 2 integrations from ${ORIGIN}?`)
    expect(content.question.message).toBe(`${ORIGIN} has a new version of these integrations that asks for more.`)
    expect(content.question.choices?.map((choice) => choice.message)).toEqual(['Runs while the browser runs'])
    expect(content.question.choices?.[0]?.detail).toBe('Site search')
    expect(content.question.detail).toBe('Site score: It now reaches an address it did not reach before')
    expect(content.question.buttons).toEqual(['Keep the old version', 'Update'])
    expect(content.question.cancelId).toBe(0)
    expect(content.question.guarded).toEqual([1])
  })

  it('leaves out an integration that asks for nothing when something else does', async () => {
    const { made, update } = await planned(
      { site: { integrations: [scoreDeclaration(), searchDeclaration()] } },
      { integrations: [scoreDeclaration(), searchDeclaration({ background: true })] }
    )
    expect(promptItemsOf(made.deps.standards, update).map((item) => item.name)).toEqual(['Site search'])
  })

  it('says that an AI agent holds the wallet beside the web when the update adds the second of the two, which the rows of the update alone do not show', async () => {
    const agent = (...codes: string[]): Integration => ({ type: 'ai-agent', id: 'helper', name: 'Helper', entry: 'agent.html', panel: 'agent.html', uses: codes.map((code) => ({ code, why: 'Needed.' })) }) as unknown as Integration
    const update = await updateOf(agent('ETH_0_1'), agent('ETH_0_1', 'WEB_FETCH_0_1'), 'agent.html')
    expect(update.refusals).toEqual([])
    const items = promptItemsOf((rigs.at(-1) as Rig).deps.standards, update)
    expect(items.map((item) => item.uses.map((use) => use.code))).toEqual([['WEB_FETCH_0_1']])
    const content = describeUpdate({ origin: ORIGIN, score: { level: undefined, badge: undefined }, items, asks: true })
    expect(content.question.facts).toContain('It can read the web and ask you to sign or pay: every payment and signature still needs your press.')
  })

  it('lists every integration when it is asked only because a new one needs the new files', async () => {
    const { made, update } = await planned({ site: { integrations: [scoreDeclaration(), searchDeclaration()] } }, { version: '2.0.0' })
    expect(update.asks).toBe(false)
    const items = promptItemsOf(made.deps.standards, update)
    expect(items.map((item) => item.name)).toEqual(['Site score', 'Site search'])
    expect(describeUpdate({ origin: ORIGIN, score: { level: undefined, badge: undefined }, items, asks: false }).question.message).toBe(`${ORIGIN} has a new version of these integrations.`)
  })
})

describe('an Address list that moves from a page to data, as a version already installed meets its next one', () => {
  const page: Integration = { type: 'address-list', id: 'mine', name: 'My accounts', entry: 'list.html', codes: ['ETH_0_1'] }
  const data: Integration = { type: 'address-list', id: 'mine', name: 'My accounts', hosting: 'data', codes: ['ETH_0_1'], paths: [{ code: 'ETH_0_1', pathTemplate: 'm/44\'/60\'/0\'/0/{i}' }] }

  it('asks the person nothing more: the reload applies it, under the same row', async () => {
    const made = createRig({ site: { integrations: [page], files: { 'list.html': '<!doctype html><title>list</title>' } } })
    rigs.push(made)
    // The hosted list answers the path the data one then declares.
    const nodes: NodeHosting = {
      start: async (): Promise<StartedNode> => ({ ok: true, invokeFor: () => async (fn) => { if (fn === 'describe') return { kind: 'derivation', pathTemplate: 'm/44\'/60\'/0\'/0/{i}' }; throw Object.assign(new Error('no'), { code: 'invalid' }) }, end: async () => {} })
    }
    const installed = await createInstallRunner({ ...made.deps, nodes }).install({ hintedUrl: ORIGIN })
    expect(installed, JSON.stringify(installed)).toMatchObject({ outcome: 'installed' })
    made.serve({ integrations: [data] })
    const read = await buildInstallPlan({ ...made.deps, skipRunnableGate: true }, { hintedUrl: ORIGIN })
    if (!read.ok) throw new Error(read.refusal.words)
    const update = planUpdate(made.deps, installedOf(made.integrations.entries(), ORIGIN), read.plan)
    expect(update.items.map((item) => [item.id, item.kind])).toEqual([[`${ORIGIN}#mine`, 'moved']])
    expect(update.asks).toBe(false)
    expect(update.refusals).toEqual([])
  })
})

describe('a Crypto whose next version adds a coin', () => {
  it('says first that the code building what the account signs is replaced', () => {
    const crypto = (...codes: string[]): Integration => ({ type: 'crypto', id: 'coin', name: 'Coin', codes, entry: 'crypto.html' } as Integration)
    const id = `${ORIGIN}#coin`
    const held = [{ id, principal: `integration:${id}` as never, declaration: crypto('NOSTR_0_1'), declarationHash: declarationHashOf(crypto('NOSTR_0_1')) }]
    const next = crypto('NOSTR_0_1', 'ETH_0_1')
    const offered = { origin: ORIGIN, root: undefined, items: [{ id, declaration: next, declarationHash: declarationHashOf(next), grants: [], uses: [], entries: [], files: [], refusals: [] }] }
    const update = planUpdate({ integrations: { roomForRows: () => 9, holdsUnreadableId: () => false } as never }, held, offered as never)
    expect(update.items[0]?.kind).toBe('widened')
    expect(update.items[0]?.grants.map((grant) => grant.id)).toEqual(['update-keys'])
    expect(update.items[0]?.grants[0]?.risk).toBeGreaterThanOrEqual(6)
  })
})

describe('a resolver that newly says which account a name is paid to', () => {
  it('asks in the resolver\'s own row, in the words the install uses', () => {
    const resolver = (codes?: string[]): Integration => ({ type: 'name-resolution', id: 'sol', name: 'Sol', namespaces: ['.sol'], entry: 'resolver.html', ...(codes === undefined ? {} : { codes }) } as Integration)
    const id = `${ORIGIN}#sol`
    const held = [{ id, principal: `integration:${id}` as never, declaration: resolver(), declarationHash: declarationHashOf(resolver()) }]
    const next = resolver(['NAMES_0_1', 'NAMES_PAY_0_1'])
    const row = { id: 'name-resolution', risk: 6, words: 'Says which account a name is paid to', optional: false }
    const offered = { origin: ORIGIN, root: undefined, items: [{ id, declaration: next, declarationHash: declarationHashOf(next), grants: [row], uses: [], entries: [{ key: '.sol' }], files: [], refusals: [] }] }
    const update = planUpdate({ integrations: { roomForRows: () => 9, holdsUnreadableId: () => false } as never }, held, offered as never)
    expect(update.items[0]?.grants).toEqual([row])
    expect(update.asks).toBe(true)
  })
})

describe('a resolver that newly reads calls to contracts', () => {
  it('is shown that row and said so, with no question of its own', () => {
    const resolver = (contracts?: unknown[]): Integration => ({ type: 'name-resolution', id: 'sol', name: 'Sol', namespaces: ['.sol'], entry: 'resolver.html', ...(contracts === undefined ? {} : { contracts }) } as unknown as Integration)
    const id = `${ORIGIN}#sol`
    const held = [{ id, principal: `integration:${id}` as never, declaration: resolver(), declarationHash: declarationHashOf(resolver()) }]
    const next = resolver([{ chainId: 1, namespace: '.sol', address: '0x1', functions: [{ signature: 'a()' }] }])
    const row = { id: 'name-calls', risk: 6, words: 'Reads calls to its contracts', optional: false }
    const offered = { origin: ORIGIN, root: undefined, items: [{ id, declaration: next, declarationHash: declarationHashOf(next), grants: [row], uses: [], entries: [{ key: '.sol' }], files: [], refusals: [] }] }
    const update = planUpdate({ integrations: { roomForRows: () => 9, holdsUnreadableId: () => false } as never }, held, offered as never)
    expect(update.items[0]?.kind).toBe('moved')
    expect(update.items[0]?.grants).toEqual([row])
    expect(update.items[0]?.facts).toContain('It now reads contract calls it did not read before')
    expect(update.asks).toBe(false)
  })
})

describe('a resolver that newly says how its names are written', () => {
  const resolver = (writtenAs?: unknown[]): Integration => ({ type: 'name-resolution', id: 'names', name: 'Names', namespaces: ['.example'], entry: 'resolver.html', ...(writtenAs === undefined ? {} : { writtenAs }) } as unknown as Integration)
  const id = `${ORIGIN}#names`

  it('asks in the resolver\'s own row and says what the address bar now offers', () => {
    const held = [{ id, principal: `integration:${id}` as never, declaration: resolver(), declarationHash: declarationHashOf(resolver()) }]
    const next = resolver([{ namespace: '.example', sign: '@', places: ['between'] }])
    const row = { id: 'name-resolution', risk: 6, words: 'the resolver row', optional: false }
    const offered = { origin: ORIGIN, root: undefined, items: [{ id, declaration: next, declarationHash: declarationHashOf(next), grants: [row], uses: [], entries: [{ key: '.example' }], files: [], refusals: [] }] }
    const update = planUpdate({ integrations: { roomForRows: () => 9, holdsUnreadableId: () => false } as never }, held, offered as never)
    expect(update.items[0]?.grants).toEqual([row])
    expect(update.items[0]?.facts).toContain('The address bar now offers names written like name@place through it')
    expect(update.asks).toBe(true)
  })
})
