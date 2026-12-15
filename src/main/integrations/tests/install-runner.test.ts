import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { createBroker } from '../../../broker/index.js'
import { baseDeps, memoryLedgerStorage } from '../../../broker/tests/index.test-helpers.js'
import { isVerifiedImplementation } from '../../../integrations/grant-record.js'
import { appRootDirectoryName } from '../../../loader/index.js'
import { integrationGrantRow } from '../../../standards/risk-table.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { createDecoderRunner } from '../../standards/decoder-runner.js'
import { runDecode } from '../../standards/decoder-host/run-decode.js'
import { goodDecoder } from '../../standards/decoder-host/tests/wasm-fixtures.js'
import { conformanceStandIn } from '../../dev/dev-integration-calls.js'
import { CANCEL } from '../install-prompt.js'
import { createInstallRunner } from '../install-runner.js'
import { createTurns } from '../turns.js'
import type { InstallRunDeps, InstallRunResult } from '../install-runner.js'
import { ORIGIN, SCORE_BASE, TRADE, createRig, pressed, refusingNodes, scoreDeclaration, searchDeclaration, sha256, standardDeclaration, tradeFile } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { MODULES } from './plan-support.js'

const rigs: Rig[] = []
const rig = (...args: Parameters<typeof createRig>): Rig => { const made = createRig(...args); rigs.push(made); return made }
afterEach(() => { setProblemNoter(() => undefined); vi.restoreAllMocks(); for (const made of rigs.splice(0)) made.dispose() })

const principalOf = (id: string): string => integrationPrincipal(ORIGIN, id) ?? ''
const refusalCodes = (result: InstallRunResult): readonly string[] => result.outcome === 'refused' ? result.refusals.map((refusal) => refusal.code) : []
const bundleDirectory = (made: Rig): string => join(made.userData, 'integrations', 'bundles', appRootDirectoryName(ORIGIN))

/** Nothing of the install is left anywhere. */
function expectUntouched (made: Rig): void {
  expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
  expect(made.integrations.grants.list()).toEqual([])
  expect(made.ledger.granted(principalOf('score'))).toEqual([])
  expect(made.registry.view.lookup(TRADE)).toBeNull()
  expect(existsSync(join(bundleDirectory(made), 'pin.json'))).toBe(false)
  expect(existsSync(join(bundleDirectory(made), 'staging'))).toBe(false)
}

describe('adding what a site offers', () => {
  it('adds the integration, its record and its rows after one question', async () => {
    const made = rig({ site: { integrations: [scoreDeclaration()] } })
    const result = await made.runner.install({ hintedUrl: ORIGIN })
    expect(result).toEqual({ outcome: 'installed', ids: [`${ORIGIN}#score`], bundleHash: undefined })
    expect(made.asked).toHaveLength(1)
    expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toMatchObject([{ id: `${ORIGIN}#score`, type: 'web3-score', state: 'on', principal: principalOf('score') }])
    expect(made.integrations.grants.get(principalOf('score'))).toMatchObject({ origin: ORIGIN, declarationId: 'score', type: 'web3-score', scope: 'browser', grantedAt: 1234 })
  })

  it('records the version the site\'s manifest wrote beside the declaration, with or without files to pin', async () => {
    const plain = rig({ site: { version: '0.1.0', integrations: [scoreDeclaration()] } })
    await plain.runner.install({ hintedUrl: ORIGIN })
    expect(plain.integrations.grants.get(principalOf('score'))?.version).toBe('0.1.0')
    const file = tradeFile()
    const pinned = rig({ site: { version: '2.3.4-beta.1', integrations: [standardDeclaration(file)], files: { 'trade.json': file } } })
    await pinned.runner.install({ hintedUrl: ORIGIN })
    expect(pinned.integrations.grants.get(principalOf('trade'))?.version).toBe('2.3.4-beta.1')
  })

  it('records the declaration it showed, so a later change of the site is ignored until accepted', async () => {
    const declaration = scoreDeclaration()
    const made = rig({ site: { integrations: [declaration] } })
    await made.runner.install({ hintedUrl: ORIGIN })
    const hash = made.integrations.grants.get(principalOf('score'))?.declarationHash
    expect(hash).toMatch(/^[0-9a-f]{64}$/)
    made.serve({ integrations: [scoreDeclaration({ name: 'Renamed' })] })
    const again = await made.runner.install({ hintedUrl: ORIGIN })
    expect(refusalCodes(again)).toEqual(['declared-differently'])
    expect(made.integrations.grants.get(principalOf('score'))?.declarationHash).toBe(hash)
    expect(made.integrations.entries().find((entry) => entry.id === `${ORIGIN}#score`)?.declaration).toMatchObject({ name: 'Site score' })
    expect(made.asked).toHaveLength(1)
  })

  it('does not ask again for what is added already', async () => {
    const made = rig({ site: { integrations: [scoreDeclaration()] } })
    await made.runner.install({ hintedUrl: ORIGIN })
    expect(refusalCodes(await made.runner.install({ hintedUrl: ORIGIN }))).toEqual(['already-added'])
    expect(made.asked).toHaveLength(1)
  })

  it('adds only what is new when a site offers more than was added', async () => {
    const made = rig({ site: { integrations: [scoreDeclaration()] } })
    await made.runner.install({ hintedUrl: ORIGIN })
    made.serve({ integrations: [scoreDeclaration(), searchDeclaration()] })
    const result = await made.runner.install({ hintedUrl: ORIGIN })
    expect(result).toMatchObject({ outcome: 'installed', ids: [`${ORIGIN}#search`] })
  })

  it('asks one question for everything, and adds all of it or none', async () => {
    const made = rig({ site: { integrations: [scoreDeclaration(), searchDeclaration()] } })
    const result = await made.runner.install({ hintedUrl: ORIGIN })
    expect(result).toMatchObject({ outcome: 'installed', ids: [`${ORIGIN}#score`, `${ORIGIN}#search`] })
    expect(made.asked).toHaveLength(1)
    expect(made.asked[0]?.title).toBe(`Add 2 integrations from ${ORIGIN} to your browser?`)
  })

  it('serialises installs: the second asks after the first is answered', async () => {
    const made = rig({ site: { integrations: [scoreDeclaration()] } })
    const [first, second] = await Promise.all([made.runner.install({ hintedUrl: ORIGIN }), made.runner.install({ hintedUrl: ORIGIN })])
    expect(first.outcome).toBe('installed')
    expect(refusalCodes(second)).toEqual(['already-added'])
    expect(made.asked).toHaveLength(1)
  })
})

describe('what a person can decline', () => {
  it('adds nothing when Cancel is pressed, and leaves no file behind', async () => {
    const made = rig({ site: { integrations: [standardDeclaration()], files: { 'trade.json': tradeFile() } } })
    made.script.press = CANCEL
    expect(await made.runner.install({ hintedUrl: ORIGIN })).toEqual({ outcome: 'cancelled' })
    expectUntouched(made)
  })

  it('keeps an optional row that was switched off, off', async () => {
    const made = rig({ site: { integrations: [searchDeclaration({ background: true })] } })
    made.script.on = () => []
    await made.runner.install({ hintedUrl: ORIGIN })
    expect(made.integrations.grants.get(principalOf('search'))?.grants).toEqual([
      { id: 'search', risk: integrationGrantRow('search').risk, optional: false, on: true },
      { id: 'background', risk: 6, optional: true, on: false }
    ])
  })

  it('grants the required rows however the switches were left', async () => {
    const made = rig({ site: { integrations: [searchDeclaration({ background: true, uses: [{ code: 'ETH_NET_0_1_READONLY', why: 'To read.' }] })] } })
    made.script.on = () => []
    await made.runner.install({ hintedUrl: ORIGIN })
    expect(made.ledger.has(principalOf('search'), 'ETH_NET_0_1_READONLY', 'read')).toBe(true)
  })
})

describe('the code grants an install makes', () => {
  const uses = [{ code: 'ETH_NET_0_1_READONLY', why: 'To read.' }, { code: 'IPFS_0_1', optional: true, why: 'To keep.' }]

  it('gives the groups to the integration, marked as asked at install, and nothing to its site', async () => {
    const made = rig({ site: { integrations: [searchDeclaration({ uses })] } })
    made.script.on = (spec) => spec.choices?.filter((choice) => choice.fixed === true).map((choice) => choice.id) ?? []
    await made.runner.install({ hintedUrl: ORIGIN })
    const held = made.ledger.granted(principalOf('search'))
    expect(held.map((row) => `${row.code}.${row.group}`)).toEqual(['ETH_NET_0_1_READONLY.read'])
    expect(held[0]).toMatchObject({ duration: 'remembered', askedAtInstall: true })
    expect(made.ledger.granted(ORIGIN)).toEqual([])
    expect(made.integrations.grants.get(principalOf('search'))?.uses).toEqual([{ code: 'ETH_NET_0_1_READONLY', groups: ['read'] }])
  })

  it('gives an optional use only the groups left on', async () => {
    const made = rig({ site: { integrations: [searchDeclaration({ uses })] } })
    made.script.on = (spec) => spec.choices?.filter((choice) => choice.fixed === true || choice.tag === 'IPFS_0_1').map((choice) => choice.id).slice(0, 3) ?? []
    await made.runner.install({ hintedUrl: ORIGIN })
    const groups = made.ledger.granted(principalOf('search')).filter((row) => row.code === 'IPFS_0_1').map((row) => row.group)
    expect(groups.length).toBeGreaterThan(0)
    expect(groups.length).toBeLessThan(2)
  })

  it('starts from none: a reinstall after a take-back that left grants holds exactly this install\'s answer', async () => {
    const made = rig({ site: { integrations: [searchDeclaration({ uses })] } })
    made.script.on = (spec) => spec.choices?.filter((choice) => choice.fixed === true).map((choice) => choice.id) ?? []
    // What the take-back of an earlier install of this declaration left: a group of the code the install gives and one of a code it does not.
    made.ledger.grant(principalOf('search'), 'ETH_NET_0_1_READONLY', ['leftover'], { duration: 'remembered', askedAtInstall: true })
    made.ledger.grant(principalOf('search'), 'IPFS_0_1', ['leftover'], { duration: 'remembered', askedAtInstall: true })
    await made.runner.install({ hintedUrl: ORIGIN })
    expect(made.ledger.granted(principalOf('search')).map((row) => `${row.code}.${row.group}`)).toEqual(['ETH_NET_0_1_READONLY.read'])
  })

  it('leaves what another integration of the same site holds', async () => {
    const made = rig({ site: { integrations: [searchDeclaration({ uses })] } })
    made.ledger.grant(principalOf('other'), 'IPFS_0_1', ['kept'], { duration: 'remembered', askedAtInstall: true })
    made.ledger.grant(ORIGIN, 'IPFS_0_1', ['kept'], { duration: 'remembered' })
    await made.runner.install({ hintedUrl: ORIGIN })
    expect(made.ledger.has(principalOf('other'), 'IPFS_0_1', 'kept')).toBe(true)
    expect(made.ledger.has(ORIGIN, 'IPFS_0_1', 'kept')).toBe(true)
  })

  it('is refused as not saved, with nothing granted or written and the refusal noted once, when the grants it would meet cannot be cleared', async () => {
    const made = rig({ site: { integrations: [searchDeclaration({ uses })] } })
    made.ledger.grant(principalOf('search'), 'IPFS_0_1', ['leftover'], { duration: 'remembered', askedAtInstall: true })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return 'note' })
    const granted = vi.fn(made.use.grantPrincipal)
    const stuck = { ...made.use, grantPrincipal: granted, forgetPrincipal: () => { throw new Error('the stored grants could not be removed') } }
    const result = await createInstallRunner({ ...made.deps, use: stuck }).install({ hintedUrl: ORIGIN })
    expect(refusalCodes(result)).toEqual(['not-saved'])
    expect(granted).not.toHaveBeenCalled()
    expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
    expect(made.integrations.grants.list()).toEqual([])
    expect(made.ledger.granted(principalOf('search')).map((row) => `${row.code}.${row.group}`)).toEqual(['IPFS_0_1.leftover'])
    expect(noted.map((note) => note.code)).toEqual(['install-grants-not-cleared'])
    expect(JSON.stringify(noted)).not.toMatch(/example|integration:/)
  })
})

describe('the capability kinds an install starts from none', () => {
  const connect = ['a.example:443']
  const leftover = { 'tcp.connect': { patterns: connect, grantedAt: 1 } }
  /** A broker over a storage that holds the kinds a take-back left under the install's principal and under another integration's; `deleteGrants` is the one a disk can refuse. */
  function brokerHolding (deleteGrants?: () => void): ReturnType<typeof createBroker> {
    const storage = memoryLedgerStorage()
    storage.grants.set(principalOf('search'), leftover)
    storage.grants.set(principalOf('other'), leftover)
    return createBroker(baseDeps({ ledgerStorage: deleteGrants === undefined ? storage : { ...storage, deleteGrants } }))
  }

  it('is refused as not saved, with nothing live and the refusal noted, when the disk will not delete the kinds a take-back left', async () => {
    const made = rig({ site: { integrations: [searchDeclaration({ capabilities: { net: { tcp: { connect } } } })] } })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return 'note' })
    const broker = brokerHolding(() => { throw new Error('the file is locked') })
    const result = await createInstallRunner({ ...made.deps, broker }).install({ hintedUrl: ORIGIN })
    expect(refusalCodes(result)).toEqual(['not-saved'])
    expect(await broker.app.grants(principalOf('search'))).toEqual([])
    expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
    expect(made.integrations.grants.list()).toEqual([])
    expect(noted.map((note) => note.code)).toEqual(['install-grants-not-cleared'])
    expect(JSON.stringify(noted)).not.toMatch(/example|integration:/)
  })

  it('leaves no kind of an earlier declaration under the same id when the declaration lists none, and leaves another integration\'s', async () => {
    const made = rig({ site: { integrations: [searchDeclaration()] } })
    const broker = brokerHolding()
    expect(await broker.integrationPrincipalsWithKinds()).toContain(principalOf('search'))
    const result = await createInstallRunner({ ...made.deps, broker }).install({ hintedUrl: ORIGIN })
    expect(result.outcome).toBe('installed')
    expect(await broker.integrationPrincipalsWithKinds()).toEqual([principalOf('other')])
  })
})

describe('what an install checks first', () => {
  it('refuses a score provider that does not answer, before asking anything', async () => {
    const made = rig({ site: { integrations: [scoreDeclaration()] } })
    delete made.providerFiles[`${SCORE_BASE}/provider.json`]
    const result = await made.runner.install({ hintedUrl: ORIGIN })
    expect(result).toMatchObject({ outcome: 'refused', refusals: [{ code: 'provider-silent', words: 'This score provider did not answer.' }] })
    expect(made.asked).toEqual([])
    expectUntouched(made)
  })

  it('refuses a request one of whose integrations the plan refuses, naming every reason', async () => {
    const made = rig({ site: { integrations: [scoreDeclaration(), { type: 'data-gathering', id: 'gather', name: 'Gather', records: ['arw'], hosting: 'component', module: 'gather.wasm', hash: sha256('gather') } as never], files: { 'gather.wasm': 'gather' } } })
    const result = await made.runner.install({ hintedUrl: ORIGIN })
    expect(refusalCodes(result)).toEqual(['not-runnable'])
    expect(made.asked).toEqual([])
  })

  it('refuses in a private window', async () => {
    const made = rig({ site: { integrations: [scoreDeclaration()] }, privateSession: true })
    expect(refusalCodes(await made.runner.install({ hintedUrl: ORIGIN }))).toEqual(['private-window'])
    expect(made.asked).toEqual([])
  })

  it('refuses a question with more rows than it can show, without asking', async () => {
    const uses = [{ code: 'ETH_NET_0_1_READONLY', why: 'To read.' }, { code: 'IPFS_0_1', why: 'To keep.' }]
    const many = Array.from({ length: 9 }, (_, n) => searchDeclaration({ id: `s${String(n)}`, uses }))
    const made = rig({ site: { integrations: many } })
    expect(refusalCodes(await made.runner.install({ hintedUrl: ORIGIN }))).toEqual(['too-many'])
    expect(made.asked).toEqual([])
  })
})

describe('the standard a site defines', () => {
  const site = (file = tradeFile(), over: Record<string, unknown> = {}) => ({ integrations: [standardDeclaration(file, over)], files: { 'trade.json': file } })

  it('is installed in the live registry only once the person agrees', async () => {
    const made = rig({ site: site() })
    expect(made.registry.view.lookup(TRADE)).toBeNull()
    expect(await made.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    expect(made.registry.view.lookup(TRADE)?.code).toBe(TRADE)
  })

  it('is refused when the file is not the declared one, or is not in the files the site publishes', async () => {
    const wrong = rig({ site: site(tradeFile(), { hash: sha256('another file') }) })
    expect(refusalCodes(await wrong.runner.install({ hintedUrl: ORIGIN }))).toEqual(['module-hash'])
    expectUntouched(wrong)
    const missing = rig({ site: { integrations: [standardDeclaration()], files: {} } })
    expect(refusalCodes(await missing.runner.install({ hintedUrl: ORIGIN }))).toEqual(['file-missing'])
    expectUntouched(missing)
  })

  it('is refused when the registry holds the code with another definition, and nothing else is kept', async () => {
    const made = rig({ site: site() })
    const other = JSON.parse(tradeFile()) as Record<string, unknown>
    other.title = 'Another trade'
    expect(made.registry.install(other as never, { official: false, host: ORIGIN }).ok).toBe(true)
    const result = await made.runner.install({ hintedUrl: ORIGIN })
    expect(refusalCodes(result)).toEqual(['module-invalid'])
    expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
    expect(made.integrations.grants.list()).toEqual([])
    expect(existsSync(bundleDirectory(made))).toBe(false)
    expect(made.registry.view.lookup(TRADE)?.title).toBe('Another trade')
  })

  it('stores the tests of its decoder in the record, with the badge, since every decoder vector expects facts', async () => {
    const wasm = goodDecoder()
    const hex = (bytes: number[]): string => bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('')
    const module = JSON.parse(tradeFile()) as Record<string, unknown>
    module.decoder = { kind: 'wasm', file: 'decoder.wasm', sha256: sha256(wasm), export: 'decode', vectors: [{ payload: hex([1, 2]), facts: 'Keep 1.2 kB' }, { payload: hex([3]), facts: 'Keep 1.2 kB' }] }
    const file = JSON.stringify(module)
    const made = rig({ site: { integrations: [standardDeclaration(file)], files: { 'trade.json': file, 'decoder.wasm': wasm } }, decoders: createDecoderRunner({ host: { request: async (job) => await runDecode(job) } }) })
    const result = await made.runner.install({ hintedUrl: ORIGIN })
    expect(result.outcome === 'refused' ? result.refusals.map((refusal) => refusal.words) : []).toEqual([])
    const record = made.integrations.grants.get(principalOf('trade'))
    expect(record?.conformance).toMatchObject({ passed: 2, answered: 2, ran: 2, failed: [], at: 1234 })
    expect(isVerifiedImplementation(record?.conformance)).toBe(true)
    expect(made.asked[0]?.facts).toContain('Checked: 2 tests passed')
  })
})

describe('the offering site\'s bundle', () => {
  const site = (version = '1.0.0', file = tradeFile()) => ({ version, integrations: [standardDeclaration(file)], files: { 'trade.json': file } })

  it('is pinned in the integrations\' store, and its hash is recorded in the record', async () => {
    const made = rig({ site: site() })
    const result = await made.runner.install({ hintedUrl: ORIGIN })
    const hash = result.outcome === 'installed' ? result.bundleHash : undefined
    expect(hash).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(hash)
    expect(existsSync(join(bundleDirectory(made), 'pin.json'))).toBe(true)
    expect(existsSync(join(made.userData, 'apps'))).toBe(false)
    expect(made.integrations.grants.get(principalOf('trade'))?.bundleHash).toBe(hash)
  })

  it('is not fetched for an integration that needs no file from the site', async () => {
    const made = rig({ site: { integrations: [scoreDeclaration()] } })
    const result = await made.runner.install({ hintedUrl: ORIGIN })
    expect(result).toMatchObject({ outcome: 'installed', bundleHash: undefined })
    expect(existsSync(bundleDirectory(made))).toBe(false)
  })

  it('refuses a second bundle for one site until the integrations it runs are updated', async () => {
    const made = rig({ site: site() })
    expect(await made.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    const pinned = await made.bundles.pinnedHash(ORIGIN)
    const second = tradeFile('TRADE_0_2')
    made.serve({
      version: '2.0.0',
      integrations: [standardDeclaration(), standardDeclaration(second, { id: 'trade2', code: 'TRADE_0_2@app.example.com', module: 'trade2.json' })],
      files: { 'trade.json': tradeFile(), 'trade2.json': second }
    })
    const result = await made.runner.install({ hintedUrl: ORIGIN, ids: ['trade2'] })
    expect(refusalCodes(result)).toEqual(['other-bundle'])
    expect(result.outcome === 'refused' ? result.refusals[0]?.words : '').toBe(`Update the integrations of ${ORIGIN} first: they run another version of its files.`)
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(pinned)
    expect(made.asked).toHaveLength(1)
  })

  it('is released with what was written when a later step fails', async () => {
    const made = rig({ site: site() })
    const real = made.integrations.grants.put.bind(made.integrations.grants)
    made.integrations.grants.put = () => { throw new Error('disk full') }
    const result = await made.runner.install({ hintedUrl: ORIGIN })
    made.integrations.grants.put = real
    expect(refusalCodes(result)).toEqual(['not-saved'])
    expectUntouched(made)
    expect(made.ledger.granted(principalOf('trade'))).toEqual([])
  })

  it('is released when the rows cannot be kept', async () => {
    const made = rig({ site: site() })
    made.integrations.change = () => ({ ok: false, reason: 'not-saved' })
    expect(refusalCodes(await made.runner.install({ hintedUrl: ORIGIN }))).toEqual(['not-saved'])
    expectUntouched(made)
  })

  it('has the rules held to the standards for good only once the install is final, the standard taken back included', async () => {
    const made = rig({ site: site() })
    const real = made.integrations.grants.put.bind(made.integrations.grants)
    const judged: Array<string | null> = []
    made.integrations.grants.put = () => {
      // The pass that judges for good asks to run while the install is under way: it waits, so it never sees a standard that is about to be taken back.
      made.registry.whenFree(() => { judged.push(made.registry.view.lookup(TRADE)?.code ?? null) })
      expect(judged).toEqual([])
      throw new Error('disk full')
    }
    const result = await made.runner.install({ hintedUrl: ORIGIN })
    made.integrations.grants.put = real
    expect(refusalCodes(result)).toEqual(['not-saved'])
    expect(judged).toEqual([null])
  })
})

describe('adding a name resolver', () => {
  const resolver = { type: 'name-resolution', id: 'sol', name: 'Sol names', namespaces: ['.sol'], entry: 'resolver.html' } as const
  const files = { 'resolver.html': '<!doctype html><title>resolver</title>' }

  it.each([['.sol'], ['.eth'], ['.com'], ['*']])('adds it for %s after the one question, and no question about a restart follows', async (namespace) => {
    const made = rig({ site: { integrations: [{ ...resolver, namespaces: [namespace] }], files } })
    const runner = createInstallRunner({ ...made.deps, nodes: refusingNodes, invokeFor: conformanceStandIn(made.registry.view) })
    expect(await runner.install({ hintedUrl: ORIGIN })).toEqual({ outcome: 'installed', ids: [`${ORIGIN}#sol`], bundleHash: expect.any(String) })
    expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toMatchObject([{ id: `${ORIGIN}#sol`, key: namespace, type: 'name-resolution' }])
    expect(made.asked).toHaveLength(1)
    expect(made.asked.map((spec) => `${spec.title ?? ''} ${spec.message ?? ''}`).join(' ')).not.toMatch(/restart/i)
  })

  it('adds nothing and asks nothing more when the person cancels', async () => {
    const made = rig({ site: { integrations: [resolver], files } })
    made.script.press = CANCEL
    const runner = createInstallRunner({ ...made.deps, nodes: refusingNodes, invokeFor: conformanceStandIn(made.registry.view) })
    expect(await runner.install({ hintedUrl: ORIGIN })).toEqual({ outcome: 'cancelled' })
    expect(made.asked).toHaveLength(1)
  })
})

describe('a link scheme the site offers', () => {
  const handler = { type: 'link-scheme', id: 'torrents', name: 'Torrent handler', schemes: ['magnet'] } as const

  it('arrives idle beside the built-in Ask each time, which stays the one in use', async () => {
    const made = rig({ site: { integrations: [handler] } })

    expect(await made.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed', ids: [`${ORIGIN}#torrents`] })

    const rows = made.integrations.entries().filter((entry) => entry.type === 'link-scheme' && entry.key === 'magnet')
    expect(rows.map((entry) => [entry.builtIn, entry.state])).toEqual([[true, 'on'], [false, 'idle']])
    expect(rows.find((entry) => entry.builtIn)?.name).toBe('Ask each time')
  })

  it('is refused hosted as a component, which a link scheme cannot be, and nothing is written', async () => {
    const made = rig({ site: { integrations: [{ ...handler, hosting: 'component', module: 'h.wasm', hash: 'a'.repeat(64) }] } })

    expect(refusalCodes(await made.runner.install({ hintedUrl: ORIGIN }))).toEqual(['not-runnable'])
    expect(made.integrations.entries().filter((entry) => entry.type === 'link-scheme')).toEqual([])
  })
})

describe('the question about replacing a Crypto', () => {
  // A Crypto for a coin the wallet does not run is let in by the test build's gate seam and tested as any module, which is all the question needs.
  const crypto = { type: 'crypto', id: 'test-crypto', name: 'Test Crypto', codes: ['XMR_0_1', 'XMR_0_2'], entry: 'crypto.html' } as const
  const files = { 'crypto.html': '<!doctype html>' }

  it('is asked once for each code of an added Crypto, after the write', async () => {
    const made = rig({ site: { integrations: [crypto], files } })
    const replaceOffer = vi.fn(async (_rows: readonly { id: string, key: string }[]) => { expect(made.integrations.entries().some((entry) => entry.id === `${ORIGIN}#test-crypto`)).toBe(true) })
    const runner = createInstallRunner({ ...made.deps, skipRunnableGate: true, replaceOffer })
    expect(await runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    expect(replaceOffer).toHaveBeenCalledOnce()
    expect(replaceOffer.mock.calls[0]?.[0]).toEqual([{ id: `${ORIGIN}#test-crypto`, key: 'XMR_0_1' }, { id: `${ORIGIN}#test-crypto`, key: 'XMR_0_2' }])
  })

  it('is not asked for an integration of another type, nor when the install is refused', async () => {
    const other = rig({ site: { integrations: [scoreDeclaration()] } })
    const none = vi.fn(async () => undefined)
    await createInstallRunner({ ...other.deps, replaceOffer: none }).install({ hintedUrl: ORIGIN })
    const refused = rig({ site: { integrations: [crypto], files } })
    await createInstallRunner({ ...refused.deps, replaceOffer: none }).install({ hintedUrl: ORIGIN })
    expect(none).not.toHaveBeenCalled()
  })

  it('still reports the install as done when the question cannot be shown', async () => {
    const made = rig({ site: { integrations: [crypto], files } })
    const runner = createInstallRunner({ ...made.deps, skipRunnableGate: true, replaceOffer: async () => { throw new Error('no window') } })
    expect(await runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed', ids: [`${ORIGIN}#test-crypto`] })
  })
})

describe('the question about replacing the AI agent', () => {
  const agent = { type: 'ai-agent', id: 'helper', name: 'Helper', entry: 'agent.html', panel: 'panel.html' } as const
  const files = { 'agent.html': '<!doctype html>', 'panel.html': '<!doctype html>' }

  it('is asked once for an added AI agent, after the write, and for the installed row it adds', async () => {
    const made = rig({ site: { integrations: [agent], files } })
    const replaceOffer = vi.fn(async (_rows: readonly { id: string, key: string }[]) => { expect(made.integrations.entries().some((entry) => entry.id === `${ORIGIN}#helper`)).toBe(true) })
    const runner = createInstallRunner({ ...made.deps, replaceOffer })
    expect(await runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed', ids: [`${ORIGIN}#helper`] })
    expect(replaceOffer).toHaveBeenCalledOnce()
    expect(replaceOffer.mock.calls[0]?.[0]).toEqual([{ id: `${ORIGIN}#helper`, key: 'ai-agent' }])
  })

  it('is asked outside the install\'s turn, so a removal on the same turns runs while it is open', async () => {
    const made = rig({ site: { integrations: [agent], files } })
    let open: (() => void) | undefined
    const asked: Promise<void> = new Promise((resolve) => { open = resolve })
    const replaceOffer = async (): Promise<void> => {
      open?.()
      return await new Promise<never>(() => {})
    }
    const turns = createTurns()
    void createInstallRunner({ ...made.deps, replaceOffer }, turns).install({ hintedUrl: ORIGIN })
    await asked
    expect(await turns(async () => 'ran')).toBe('ran')
  })

  it('adds the first AI agent as the one in use and any other beside it idle', async () => {
    const made = rig({ site: { integrations: [agent, { ...agent, id: 'second', name: 'Second' }], files } })
    await made.runner.install({ hintedUrl: ORIGIN })
    expect(made.integrations.entries().filter((entry) => entry.type === 'ai-agent').map((entry) => [entry.name, entry.state])).toEqual([['Helper', 'on'], ['Second', 'idle']])
  })

  it('refuses an AI agent whose panel is not among the files of its site', async () => {
    const made = rig({ site: { integrations: [agent], files: { 'agent.html': '<!doctype html>' } } })
    const result = await made.runner.install({ hintedUrl: ORIGIN })
    expect(result.outcome).toBe('refused')
    expect(made.integrations.entries().some((entry) => entry.type === 'ai-agent')).toBe(false)
  })

  it('turns AI agents on when one is added, and says so in the question while they are off', async () => {
    const made = rig({ site: { integrations: [agent], files } })
    let on = false
    const asked: string[] = []
    const runner = createInstallRunner({
      ...made.deps,
      agentSwitch: { isOn: () => on, turnOn: () => { on = true } },
      ask: async (caller, spec, signal) => { asked.push(spec.message ?? ''); return await made.deps.ask(caller, spec, signal) }
    })
    expect(await runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    expect(asked[0]).toContain('AI agents are off in your browser, and adding Helper turns them on.')
    expect(on).toBe(true)
  })

  it('does not mention the switch when AI agents are already on, and leaves it off when the install is cancelled', async () => {
    const made = rig({ site: { integrations: [agent], files } })
    const asked: string[] = []
    const withSwitch = (isOn: boolean, answer: 'add' | 'cancel') => {
      const state = { on: isOn }
      const runner = createInstallRunner({
        ...made.deps,
        agentSwitch: { isOn: () => state.on, turnOn: () => { state.on = true } },
        ask: async (_caller, spec) => { asked.push(spec.message ?? ''); return { clicked: true, response: answer === 'add' ? 1 : 0, chosen: (spec.choices ?? []).map((choice) => choice.id), checkboxChecked: false } }
      })
      return { runner, state }
    }
    const cancelled = withSwitch(false, 'cancel')
    expect(await cancelled.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'cancelled' })
    expect(cancelled.state.on).toBe(false)
    const already = withSwitch(true, 'add')
    expect(await already.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    expect(asked[1]).not.toContain('AI agents are off')
  })

  it('is not asked when the install is refused', async () => {
    const none = vi.fn(async () => undefined)
    const refused = rig({ site: { integrations: [{ ...agent, hosting: 'data' }], files } })
    await createInstallRunner({ ...refused.deps, replaceOffer: none }).install({ hintedUrl: ORIGIN })
    expect(none).not.toHaveBeenCalled()
  })
})

describe('the rules as they stand when the answers are written', () => {
  // The plan allows both uses: PAY_0_1@bisq.eth is no code the browser holds, so it reaches no keys beside IPFS_0_1. A standard that defines it, arriving while the
  // question is open, makes it one that reaches payments, and the rules refuse a code that can send data out beside it.
  const uses = [{ code: 'PAY_0_1@bisq.eth', why: 'To pay.' }, { code: 'IPFS_0_1', why: 'To keep.' }]
  const file = tradeFile()
  const site = { integrations: [standardDeclaration(file, { uses })], files: { 'trade.json': file } }
  const arrives = (made: Rig): InstallRunDeps['ask'] => async (caller, spec, signal) => {
    expect(made.registry.install(MODULES.payments, { official: false, host: 'https://bisq.eth' }).ok).toBe(true)
    return await made.deps.ask(caller, spec, signal)
  }

  it('writes both uses when no standard arrives while the question is open', async () => {
    const made = rig({ site })
    expect(await made.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    expect(made.ledger.granted(principalOf('trade')).some((row) => row.code === 'IPFS_0_1')).toBe(true)
  })

  it('refuses an install whose answers the rules of that moment refuse, in the refusal\'s words, and writes no group of it', async () => {
    const made = rig({ site })
    const result = await createInstallRunner({ ...made.deps, ask: arrives(made) }).install({ hintedUrl: ORIGIN })
    expect(refusalCodes(result)).toEqual(['sends-out', 'sends-out'])
    expect(result).toMatchObject({ outcome: 'refused', refusals: [{ words: expect.stringContaining('cannot use IPFS_0_1') }, { words: expect.stringContaining('(PAY_0_1@bisq.eth)') }] })
    expect(made.ledger.granted(principalOf('trade'))).toEqual([])
    expect(made.integrations.grants.get(principalOf('trade'))).toBeUndefined()
    expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
    expect(made.registry.view.lookup(TRADE)).toBeNull()
  })

  it('judges the answers again after the last wait before the rows are written: a standard that lands while the kinds are granted refuses the install, which takes everything back', async () => {
    const withKind = { integrations: [standardDeclaration(file, { uses, capabilities: { secrets: {} } })], files: { 'trade.json': file } }
    const made = rig({ site: withKind })
    let landed = false
    // The broker's registration is the wait the install makes after its last judgment of the answers: the standard arrives there.
    const broker: InstallRunDeps['broker'] = { ...made.deps.broker, registerApp: async (...args) => {
      if (!landed) {
        landed = true
        expect(made.registry.install(MODULES.payments, { official: false, host: 'https://bisq.eth' }).ok).toBe(true)
      }
      await made.deps.broker.registerApp(...args)
    } }
    const result = await createInstallRunner({ ...made.deps, broker }).install({ hintedUrl: ORIGIN })
    expect(landed).toBe(true)
    expect(refusalCodes(result)).toEqual(['sends-out', 'sends-out'])
    expect(made.ledger.granted(principalOf('trade'))).toEqual([])
    expect(made.integrations.grants.get(principalOf('trade'))).toBeUndefined()
    expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
    expect(made.registry.view.lookup(TRADE)).toBeNull()
  })
})

describe('a step of an install that cannot be taken back', () => {
  /** An install the registry refuses to write, whose take-back of the principal's grants fails with `failure`. */
  async function refusedWithStuckGrants (failure: Error): Promise<{ noted: NewProblem[], warned: string[], made: Rig, result: InstallRunResult }> {
    const made = rig({ site: { integrations: [scoreDeclaration()] } })
    made.integrations.change = () => ({ ok: false, reason: 'not-saved' })
    const warned: string[] = []
    vi.spyOn(console, 'warn').mockImplementation((line: unknown) => { warned.push(String(line)) })
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return 'note' })
    const result = await createInstallRunner({ ...made.deps, use: stuckAfterStart(made, failure) }).install({ hintedUrl: ORIGIN })
    return { noted, warned, made, result }
  }

  /** The grants of a principal an install starts from none for are cleared as they are; every forget after it, which is the take-back's, fails. */
  function stuckAfterStart (made: Rig, failure: Error): Rig['use'] {
    let first = true
    return { ...made.use, forgetPrincipal: (principal) => { if (!first) throw failure; first = false; made.use.forgetPrincipal(principal) } }
  }

  it('is said in the log and noted once where the person reads problems, in words that name no site, and the install is still refused', async () => {
    const { noted, warned, result, made } = await refusedWithStuckGrants(new Error('the stored grants could not be removed'))
    expect(result.outcome).toBe('refused')
    expect(noted.map((note) => note.code)).toEqual(['install-take-back-failed'])
    expect(noted[0]?.area).toBe('integration')
    expect(JSON.stringify(noted)).not.toMatch(/example|integration:/)
    expect(warned.some((line) => line.includes('a step of an install could not be taken back: Error: the stored grants could not be removed'))).toBe(true)
    // The steps taken back before it still were: the record of the install is gone.
    expect(made.integrations.grants.list()).toEqual([])
  })

  it('is noted once for each step that fails, and for none that goes through', async () => {
    const made = rig({ site: { integrations: [scoreDeclaration()] } })
    made.integrations.change = () => ({ ok: false, reason: 'not-saved' })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.spyOn(made.integrations.grants, 'delete').mockImplementation(() => { throw new Error('the record could not be removed') })
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return 'note' })
    const stuck = stuckAfterStart(made, new Error('the stored grants could not be removed'))
    expect((await createInstallRunner({ ...made.deps, use: stuck }).install({ hintedUrl: ORIGIN })).outcome).toBe('refused')
    expect(noted.map((note) => note.code)).toEqual(['install-take-back-failed', 'install-take-back-failed'])
    expect(new Set(noted.map((note) => note.summary)).size).toBe(1)
  })

  it('is noted for no take-back that goes through', async () => {
    const made = rig({ site: { integrations: [scoreDeclaration()] } })
    made.integrations.change = () => ({ ok: false, reason: 'not-saved' })
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return 'note' })
    expect((await made.runner.install({ hintedUrl: ORIGIN })).outcome).toBe('refused')
    expect(noted).toEqual([])
  })
})
