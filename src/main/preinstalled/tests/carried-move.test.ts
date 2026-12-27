// A profile's copy of a site the build carries, moved to the files a newer build holds: over the real install runner, registry, grant store and bundle store, with no network.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Integration } from '../../../contracts/index.js'
import { setState } from '../../../integrations/registry-edit.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { createInstallRunner } from '../../integrations/install-runner.js'
import { createTurns } from '../../integrations/turns.js'
import { ORIGIN, createRig, modelNodes, searchDeclaration, standardDeclaration, tradeFile } from '../../integrations/tests/install-rig.js'
import type { Rig } from '../../integrations/tests/install-rig.js'
import type { MoveExtras } from '../carried-move.js'
import type { ListedSite } from '../listed.js'
import { startPreinstalls } from '../start.js'
import { setupPanelOf } from '../../integration-host/account-panel.js'
import { ACCOUNT_DECLARATION, BTC_CRYPTO_DECLARATION, ETH_CRYPTO_DECLARATION, NOSTR_CRYPTO_DECLARATION } from '../../../packages/wallet/integration/declaration.js'
import { PUBLISHER, listedFrom } from './site-fixture.js'

const rigs: Rig[] = []
const noted: NewProblem[] = []
afterEach(() => {
  for (const made of rigs.splice(0)) made.dispose()
  noted.length = 0
  setProblemNoter(() => undefined)
})
const rig = (...args: Parameters<typeof createRig>): Rig => { const made = createRig(...args); rigs.push(made); return made }

const trade = { integrations: [standardDeclaration()], files: { 'trade.json': tradeFile() } }
const principal = integrationPrincipal(ORIGIN, 'trade') ?? ''

/** What a build lists of `site`, as a packet of its own store is listed. */
async function build (ids: readonly string[], site: NonNullable<Parameters<typeof createRig>[0]>['site']): Promise<ListedSite> {
  return { ...await listedFrom(rig(site === undefined ? {} : { site }), ids, { ownWallet: true }), declarations: site?.integrations ?? [], fromBuild: true as const }
}

const extras = (more: Partial<MoveExtras> = {}): MoveExtras => ({ hosts: { sleep: async () => {}, end: async () => {} }, relaunch: async () => {}, ...more })

async function firstStart (made: Rig, listed: ListedSite): Promise<void> {
  const results = await startPreinstalls({ install: made.deps, turns: createTurns(), userData: made.userData, privateSession: false, sites: [listed], testHosts: 'not-for-carried', packageOrigins: new Set([ORIGIN]) })
  expect(results).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
}

/** A start of a build that lists `listed`, with every route of the network gone; true when the pinned files moved. */
async function laterStart (made: Rig, listed: ListedSite, moves: MoveExtras = extras(), privateSession = false): Promise<boolean> {
  setProblemNoter((problem) => { noted.push(problem) })
  for (const url of Object.keys(made.routes)) delete made.routes[url]
  const before = await made.bundles.pinnedHash(ORIGIN)
  await startPreinstalls({ install: made.deps, turns: createTurns(), userData: made.userData, privateSession, sites: [listed], testHosts: 'not-for-carried', packageOrigins: new Set([ORIGIN]), moves })
  return await made.bundles.pinnedHash(ORIGIN) !== before
}

const versionHeld = (made: Rig): string | undefined => made.integrations.grants.get(principal)?.version

describe('a copy an earlier build added', () => {
  const newer = async (): Promise<ListedSite> => await build(['trade'], { ...trade, version: '1.1.0' })

  it('moves to the build\'s files with no network, keeping its row and its record, and asks the person nothing', async () => {
    const made = rig()
    await firstStart(made, await build(['trade'], trade))
    const ids = made.integrations.entries().filter((row) => !row.builtIn).map((row) => row.id)
    const grants = made.integrations.grants.get(principal)?.grants
    const listed = await newer()
    expect(await laterStart(made, listed)).toBe(true)
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(listed.site.bundleHash)
    expect(made.integrations.grants.get(principal)?.bundleHash).toBe(listed.site.bundleHash)
    expect(versionHeld(made)).toBe('1.1.0')
    expect(made.integrations.entries().filter((row) => !row.builtIn).map((row) => row.id)).toEqual(ids)
    expect(made.integrations.grants.get(principal)?.grants).toEqual(grants)
    expect(made.asked).toEqual([])
    expect(noted).toEqual([])
  })

  it('stays switched off when the person switched it off', async () => {
    const made = rig()
    await firstStart(made, await build(['trade'], trade))
    const row = made.integrations.entries().find((entry) => !entry.builtIn)!
    made.integrations.change((entries) => setState(entries, { id: row.id, key: row.key }, 'off', { enforced: true }))
    expect(await laterStart(made, await newer())).toBe(true)
    expect(made.integrations.entries().find((entry) => !entry.builtIn)?.state).toBe('off')
  })

  it('stays removed when the person removed it', async () => {
    const made = rig()
    await firstStart(made, await build(['trade'], trade))
    made.integrations.change((entries) => ({ ok: true, entries: entries.filter((entry) => entry.builtIn) }))
    for (const grant of made.integrations.grants.list()) made.integrations.grants.delete(grant.principal)
    expect(await laterStart(made, await newer())).toBe(false)
    expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
    expect(noted).toEqual([])
  })

  it('is moved once for each build, so a later version from its own site is not taken back', async () => {
    const made = rig()
    await firstStart(made, await build(['trade'], trade))
    const listed = await newer()
    await laterStart(made, listed)
    const read = vi.fn(listed.read)
    const grant = made.integrations.grants.get(principal)!
    made.integrations.grants.put({ ...grant, bundleHash: 'from the site since' })
    expect(await laterStart(made, { ...listed, read })).toBe(false)
    expect(read).not.toHaveBeenCalled()
  })

  it('does not take back a version newer than the build\'s', async () => {
    const made = rig()
    await firstStart(made, await build(['trade'], { ...trade, version: '2.0.0' }))
    const held = await made.bundles.pinnedHash(ORIGIN)
    expect(await laterStart(made, await newer())).toBe(false)
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(held)
    expect(versionHeld(made)).toBe('2.0.0')
  })

  it('keeps working as it was when its publisher is not the build\'s, and is not stopped', async () => {
    const made = rig()
    await firstStart(made, await build(['trade'], trade))
    const held = await made.bundles.pinnedHash(ORIGIN)
    const grant = made.integrations.grants.get(principal)!
    made.integrations.grants.put({ ...grant, publisher: { kind: 'dnslink', key: 'another' } })
    expect(await laterStart(made, await newer())).toBe(false)
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(held)
    expect(made.integrations.grants.stopped().has(principal)).toBe(false)
    expect(noted.map((problem) => problem.code)).toEqual(['carried-copy-kept'])
  })

  it('keeps the earlier copy when the new files cannot be read, and tries again at the next start', async () => {
    const made = rig()
    await firstStart(made, await build(['trade'], trade))
    const held = await made.bundles.pinnedHash(ORIGIN)
    const listed = await newer()
    expect(await laterStart(made, { ...listed, read: async () => { throw new Error('damaged') } })).toBe(false)
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(held)
    expect(await laterStart(made, listed)).toBe(true)
  })

  it('leaves a private session alone', async () => {
    const made = rig()
    await firstStart(made, await build(['trade'], trade))
    const held = await made.bundles.pinnedHash(ORIGIN)
    expect(await laterStart(made, await newer(), extras(), true)).toBe(false)
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(held)
  })

  it('moves a declaration that changed, answering the update question as drawn', async () => {
    const made = rig()
    await firstStart(made, await build(['search'], { integrations: [searchDeclaration()] }))
    const changed: Integration = searchDeclaration({ url: 'https://other.example/?q=%s' })
    await laterStart(made, await build(['search'], { integrations: [changed], version: '1.1.0' }))
    expect(noted.map((problem) => problem.detail)).toEqual([])
    expect(made.integrations.entries().find((entry) => !entry.builtIn)?.declaration).toMatchObject({ url: 'https://other.example/?q=%s' })
  })

  it('of the wallet, whose Cryptos named the codes that send among their uses, moves to one that uses none, and its Account has its panel again', async () => {
    const wallet = [ACCOUNT_DECLARATION, ETH_CRYPTO_DECLARATION, BTC_CRYPTO_DECLARATION, NOSTR_CRYPTO_DECLARATION].map(({ icon: _picture, ...each }): Integration => each)
    const files = Object.fromEntries(['panel.html', 'eth-host.js', 'btc-host.js', 'nostr-host.js'].map((path) => [path, 'export {}']))
    const sending: Readonly<Record<string, string>> = { [ETH_CRYPTO_DECLARATION.id]: 'ETH_NET_0_1', [BTC_CRYPTO_DECLARATION.id]: 'BTC_NET_0_1' }
    const earlier = wallet.map((each): Integration => {
      const code = sending[each.id]
      if (each.type !== 'crypto' || code === undefined) return each
      const { sends: _ways, ...rest } = each
      return { ...rest, uses: [...rest.uses ?? [], { code, optional: true, why: 'Sends.' }] }
    })
    const ids = wallet.map((each) => each.id)
    const made = rig()
    const panel = (): string | undefined => setupPanelOf(made.integrations, `${ORIGIN}#${ACCOUNT_DECLARATION.id}`, (origin) => origin === ORIGIN)?.url
    await firstStart(made, await build(ids, { integrations: earlier, files }))
    expect(panel()).toBeUndefined()
    await laterStart(made, await build(ids, { integrations: wallet, files, version: '1.1.0' }))
    expect(noted.map((problem) => problem.detail)).toEqual([])
    expect(panel()).toBe(`${ORIGIN}/panel.html`)
    const granted = made.integrations.grants.list().flatMap((grant) => grant.uses.map((use) => use.code))
    expect(granted).toContain('ETH_NET_0_1_READONLY')
    expect(granted.filter((code) => Object.values(sending).includes(code))).toEqual([])
  })
})

describe('a copy whose newer version runs a program on this computer', () => {
  const program = (args: readonly string[], more: Record<string, unknown> = {}) => ({ name: 'tool', title: 'Tool', file: 'tool', commands: { run: args }, ...more })
  const model = (programs?: readonly unknown[], name = 'Model'): Integration => ({ type: 'network-node', id: 'model', name, hosting: 'page', codes: ['LLM_0_1'], entry: 'node.html', ...(programs === undefined ? {} : { capabilities: { native: { programs } } }) }) as unknown as Integration
  const site = (declaration: Integration, version: string) => ({ integrations: [declaration, standardDeclaration()], files: { 'node.html': '<!doctype html>', 'trade.json': tradeFile() }, version })
  const node = integrationPrincipal(ORIGIN, 'model') ?? ''
  const mayRun = async (made: Rig): Promise<readonly string[]> => (await made.broker.app.grants(node as never)).flatMap((grant) => grant.capability === 'native.run' ? grant.patterns : [])
  const programsHeld = (made: Rig): unknown => made.integrations.entries().find((entry) => entry.principal === node)?.declaration?.capabilities?.native?.programs

  /** A profile that holds the model of `held`: added by the person, who answered the question about its program. */
  async function heldBy (held: Integration): Promise<Rig> {
    const plain = rig({ site: site(held, '1.0.0') })
    const made: Rig = { ...plain, deps: { ...plain.deps, nodes: modelNodes } }
    expect(await createInstallRunner(made.deps).install({ hintedUrl: `${ORIGIN}/`, ids: ['model', 'trade'] })).toMatchObject({ outcome: 'installed' })
    // Its publisher is the one the build records: another would keep the copy for that alone.
    for (const grant of made.integrations.grants.list()) made.integrations.grants.put({ ...grant, publisher: PUBLISHER })
    made.asked.length = 0
    return made
  }

  it.each([
    ['it ran none before', model(), []],
    ['a command of the one the person allowed changed', model([program(['--serve'])]), ['tool']],
    ['the file of the one the person allowed changed', model([program(['--listen'], { file: 'other' })]), ['tool']]
  ])('stays as it is when %s, and nothing may run that the person was not asked about', async (_why, held, allowed) => {
    const made = await heldBy(held)
    const pinned = await made.bundles.pinnedHash(ORIGIN)
    const before = programsHeld(made)
    expect(await mayRun(made)).toEqual(allowed)
    expect(await laterStart(made, await build(['model', 'trade'], site(model([program(['--listen'])]), '1.1.0')))).toBe(false)
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(pinned)
    expect(programsHeld(made)).toEqual(before)
    expect(await mayRun(made)).toEqual(allowed)
    expect(noted.map((problem) => [problem.code, problem.detail])).toEqual([['carried-copy-kept', expect.stringContaining('only the person may allow')]])
  })

  it('moves when the program is the one the person allowed, word for word', async () => {
    const made = await heldBy(model([program(['--listen'])]))
    expect(await laterStart(made, await build(['model', 'trade'], site(model([program(['--listen'])], 'Newer model'), '1.1.0')))).toBe(true)
    expect(noted).toEqual([])
    expect(await mayRun(made)).toEqual(['tool'])
  })

  it('moves when the program is in an integration the person does not hold, and does not add it', async () => {
    const made = rig()
    await firstStart(made, await build(['trade'], trade))
    expect(await laterStart(made, await build(['trade', 'model'], site(model([program(['--listen'])]), '1.1.0')))).toBe(true)
    expect(noted).toEqual([])
    expect(await mayRun(made)).toEqual([])
    expect(made.integrations.entries().some((entry) => entry.principal === node)).toBe(false)
  })
})

describe('a copy that brings rows of its own to "Load sites from"', () => {
  const reader = (name = 'Reader'): Integration => ({
    type: 'protocol', id: 'reader', name, schemes: ['web3'], entry: 'reader.html',
    loadRows: [{ record: 'web3', id: 'node', mode: 'on', source: 'Its node', note: 'checked' }, { record: 'web3', id: 'gateways', mode: 'ask', source: 'Its gateways', note: 'checked' }]
  } as unknown as Integration)
  const site = (version: string, name?: string) => ({ integrations: [reader(name)], files: { 'reader.html': `<!doctype html><title>${version}</title>` }, version })
  const rows = (made: Rig) => made.integrations.entries().filter((entry) => !entry.builtIn).map((entry) => ({ id: entry.id, state: entry.state, name: entry.declaration?.name }))

  it.each([['the same', undefined], ['another', 'Newer reader']])('moves to the build\'s files under %s declaration, each row in the mode the person gave it', async (_what, name) => {
    const made = rig()
    await firstStart(made, await build(['reader'], site('1.0.0')))
    const held = rows(made)
    expect(held.map((row) => row.id)).toEqual(['', '@web3.node', '@web3.gateways'].map((suffix) => `${ORIGIN}#reader${suffix}`))
    made.integrations.change((entries) => setState(entries, { id: `${ORIGIN}#reader@web3.gateways`, key: 'web3' }, 'on', { enforced: true }))
    const listed = await build(['reader'], site('1.1.0', name))
    expect(await laterStart(made, listed)).toBe(true)
    expect(noted).toEqual([])
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(listed.site.bundleHash)
    expect(rows(made)).toEqual(held.map((row) => ({ ...row, name: name ?? 'Reader', state: 'on' })))
  })
})

describe('a copy whose newer version reaches the wallet as the held one did not', () => {
  const agent = (...codes: string[]): Integration => ({ type: 'ai-agent', id: 'helper', name: 'Helper', entry: 'agent.html', panel: 'panel.html', uses: codes.map((code) => ({ code, optional: code !== 'LLM_0_1', why: 'Needed.' })) }) as unknown as Integration
  const site = (declaration: Integration, version: string) => ({ integrations: [declaration], files: { 'agent.html': '<!doctype html>', 'panel.html': '<!doctype html>' }, version })
  const helper = integrationPrincipal(ORIGIN, 'helper') ?? ''
  const granted = (made: Rig): readonly string[] => made.integrations.grants.get(helper)?.uses.map((use) => use.code) ?? []
  const declared = (made: Rig): readonly string[] => made.integrations.entries().find((entry) => entry.principal === helper)?.declaration?.uses?.map((use) => use.code) ?? []

  it.each([
    ['a code of the wallet to one that had none', ['LLM_0_1'], ['LLM_0_1', 'ETH_0_1']],
    ['a page reader to one that has the wallet', ['ETH_0_1'], ['ETH_0_1', 'WEB_FETCH_0_1']]
  ])('stays as it is when it adds %s, so nothing of it is allowed with nobody asked', async (_what, before, after) => {
    const made = rig()
    await firstStart(made, await build(['helper'], site(agent(...before), '1.0.0')))
    const pinned = await made.bundles.pinnedHash(ORIGIN)
    const had = granted(made)
    expect(await laterStart(made, await build(['helper'], site(agent(...after), '1.1.0')))).toBe(false)
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(pinned)
    expect(granted(made)).toEqual(had)
    expect(declared(made)).toEqual(before)
    expect(noted.map((problem) => [problem.code, problem.detail])).toEqual([['carried-copy-kept', expect.stringContaining('only the person may allow')]])
  })

  it.each([
    ['a page reader to one with no wallet', ['LLM_0_1'], ['LLM_0_1', 'WEB_FETCH_0_1']],
    ['nothing to one that has both', ['LLM_0_1', 'ETH_0_1', 'WEB_FETCH_0_1'], ['LLM_0_1', 'ETH_0_1', 'WEB_FETCH_0_1']]
  ])('moves when it adds %s', async (_what, before, after) => {
    const made = rig()
    await firstStart(made, await build(['helper'], site(agent(...before), '1.0.0')))
    expect(await laterStart(made, await build(['helper'], site(agent(...after), '1.1.0')))).toBe(true)
    expect(declared(made)).toEqual(after)
    expect(noted).toEqual([])
  })
})

describe('a copy that provides the Crypto a coin uses', () => {
  const coin: Integration = { type: 'crypto', id: 'coin', name: 'Coin', codes: ['ETH_0_1'], entry: 'crypto.html' } as Integration
  const site = (words: string, version: string) => ({ integrations: [coin], files: { 'crypto.html': `<!doctype html><title>${words}</title>` }, version })

  async function activeCoin (): Promise<{ made: Rig, held: string | undefined, listed: ListedSite }> {
    const made = rig()
    await firstStart(made, await build(['coin'], site('one', '1.0.0')))
    const row = made.integrations.entries().find((entry) => !entry.builtIn)!
    expect(made.integrations.change((entries) => setState(entries, { id: row.id, key: row.key }, 'on', { enforced: true })).ok).toBe(true)
    return { made, held: await made.bundles.pinnedHash(ORIGIN), listed: await build(['coin'], site('two', '1.1.0')) }
  }

  it('is put back when a connected site\'s address would change under the new one', async () => {
    const { made, held, listed } = await activeCoin()
    // The addresses are read of the copy in place, and compared once the new one is.
    const pinned: Array<string | undefined> = []
    const addressesKept = vi.fn(async () => {
      pinned.push(await made.bundles.pinnedHash(ORIGIN))
      return async () => {
        pinned.push(await made.bundles.pinnedHash(ORIGIN))
        return { moved: 'dapp.example', unchecked: [] }
      }
    })
    await laterStart(made, listed, extras({ addressesKept }))
    expect(addressesKept).toHaveBeenCalledWith(expect.objectContaining({ type: 'crypto', key: 'ETH_0_1' }))
    expect(pinned).toEqual([held, listed.site.bundleHash])
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(held)
    expect(noted.map((problem) => problem.detail)).toEqual([expect.stringContaining('dapp.example')])
  })

  it('moves all the same when a connected site\'s address cannot be compared, names the site, and is not looked at again', async () => {
    const { made, listed } = await activeCoin()
    const addressesKept = vi.fn(async () => async () => ({ unchecked: ['dapp.example', 'other.example'] }))
    expect(await laterStart(made, listed, extras({ addressesKept }))).toBe(true)
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(listed.site.bundleHash)
    expect(noted).toEqual([expect.objectContaining({ code: 'carried-copy-uncompared', detail: `${ORIGIN}: dapp.example, other.example` })])
    await laterStart(made, listed, extras({ addressesKept }))
    expect(addressesKept).toHaveBeenCalledTimes(1)
  })

  it('moves when its own files cannot be read any more, and says it could not be put back when a site\'s address is another one', async () => {
    const { made, listed } = await activeCoin()
    vi.spyOn(made.deps.bundles, 'readFile').mockResolvedValue(undefined)
    expect(await laterStart(made, listed, extras({ addressesKept: async () => async () => ({ moved: 'dapp.example', unchecked: [] }) }))).toBe(true)
    expect(noted.map((problem) => problem.detail)).toEqual([expect.stringContaining('dapp.example would change under this version\'s copy, and the earlier copy could not be put back')])
  })

  it('stays moved when every connected site keeps its address', async () => {
    const { made, listed } = await activeCoin()
    expect(await laterStart(made, listed, extras({ addressesKept: async () => async () => ({ unchecked: [] }) }))).toBe(true)
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(listed.site.bundleHash)
  })

})
