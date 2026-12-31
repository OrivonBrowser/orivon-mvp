// The pre-install over the real install runner, the real registry, grant store and bundle store, and a site served from a snapshot.
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { claimedSchemes } from '../../../integrations/claimed-schemes.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import { add } from '../../../integrations/registry-edit.js'
import { allowedInPrivateWindows } from '../../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { PairedNames } from '../../../integrations/package-name.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { integrationIdOf } from '../../../trust/integration-subject.js'
import { identityOfEntry } from '../../integrations/integration-verdicts.js'
import type { Integration } from '../../../contracts/index.js'
import type { ConformanceInvoke } from '../../../standards/conformance.js'
import type { NodeHosting } from '../../integrations/node-hosting.js'
import type { CarriedFile, SiteExtensions } from '../../integrations/carried-extensions.js'
import { askEachTimeId, askEachTimeRow, systemRow, systemRowId } from '../../integrations/builtins/link-schemes.js'
import { createInstallRunner } from '../../integrations/install-runner.js'
import { setLinkChoice } from '../../integrations/link-scheme-rows.js'
import { createTurns } from '../../integrations/turns.js'
import { pngOf } from '../../integrations/tests/icon-fixtures.js'
import { ORIGIN, createRig, refusingNodes, scoreDeclaration, searchDeclaration, sha256, standardDeclaration, tradeFile } from '../../integrations/tests/install-rig.js'
import type { Rig } from '../../integrations/tests/install-rig.js'
import type { QuestionSpec } from '../../shell/question/question-spec.js'
import { startPreinstalls } from '../start.js'
import { PUBLISHER, listedFrom } from './site-fixture.js'

// What the install asked, as the answer as drawn was handed it; the answer itself is the real one.
const questions = vi.hoisted(() => ({ asked: [] as QuestionSpec[] }))
vi.mock('../as-drawn.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../as-drawn.js')>()
  return { ...actual, answerAsDrawn: (spec: QuestionSpec) => { questions.asked.push(spec); return actual.answerAsDrawn(spec) } }
})

/** `entries` with the two built-in rows a scheme starts with, 'Ask each time' active. */
function withBuiltIns (entries: readonly IntegrationEntry[]): readonly IntegrationEntry[] {
  const asking = add(entries, askEachTimeRow('bitcoin'))
  const both = asking.ok ? add(asking.entries, systemRow('bitcoin')) : asking
  if (!both.ok) throw new Error(both.reason)
  return both.entries
}

const rigs: Rig[] = []
afterEach(() => {
  for (const made of rigs.splice(0)) made.dispose()
  questions.asked.length = 0
  setProblemNoter(() => undefined)
})
const rig = (...args: Parameters<typeof createRig>): Rig => { const made = createRig(...args); rigs.push(made); return made }
const served = { integrations: [standardDeclaration()], files: { 'trade.json': tradeFile() } }
const principal = integrationPrincipal(ORIGIN, 'trade') ?? ''

async function preinstall (made: Rig, listed: Awaited<ReturnType<typeof listedFrom>>, privateSession = false, siteExtensions?: SiteExtensions, withExtensions?: boolean, packageOrigins?: ReadonlySet<string>) {
  return await startPreinstalls({ install: siteExtensions === undefined ? made.deps : { ...made.deps, siteExtensions }, turns: createTurns(), userData: made.userData, privateSession, sites: [listed], ...(withExtensions === undefined ? {} : { withExtensions }), ...(packageOrigins === undefined ? {} : { packageOrigins }) })
}

describe('a site added from the build\'s snapshot', () => {
  it('is added with no question, from a site the network serves none of', async () => {
    const source = rig({ site: served })
    const listed = await listedFrom(source, ['trade'])
    const made = rig()
    expect(Object.keys(made.routes)).not.toContain(`${ORIGIN}/trade.json`)
    expect(await preinstall(made, listed)).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
    expect(made.asked).toEqual([])
    expect(made.integrations.entries().filter((entry) => !entry.builtIn).map((entry) => entry.id)).toEqual([`${ORIGIN}#trade`])
  })

  it.each([
    ['a score provider\'s packet', { integrations: [scoreDeclaration()] }, 'score'],
    ['any other site', served, 'trade']
  ])('asks the score of %s as an install does, since a carried extension keeps the judgement it gives', async (_what, site, id) => {
    const listed = await listedFrom(rig({ site }), [id])
    const made = rig()
    const lookup = vi.fn(made.deps.softeningFor)
    expect(await startPreinstalls({ install: { ...made.deps, softeningFor: lookup }, turns: createTurns(), userData: made.userData, privateSession: false, sites: [listed] })).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
    expect(lookup).toHaveBeenCalledTimes(1)
  })

  it('writes the row and the record a network add of the same files writes, and is judged under the same identity', async () => {
    const network = rig({ site: served })
    await network.runner.install({ hintedUrl: `${ORIGIN}/` })
    const listed = await listedFrom(network, ['trade'])
    const made = rig()
    await preinstall(made, listed)
    const asRows = (target: Rig) => target.integrations.entries().filter((entry) => !entry.builtIn).map(({ installedAt: _at, ...rest }) => rest)
    expect(asRows(made)).toEqual(asRows(network))
    const strip = ({ grantedAt: _granted, conformance, publisher: _publisher, ...rest }: NonNullable<ReturnType<Rig['integrations']['grants']['get']>>) => ({ ...rest, conformance: conformance === undefined ? undefined : { ...conformance, at: 0 } })
    const pre = made.integrations.grants.get(principal)
    const net = network.integrations.grants.get(principal)
    expect(strip(pre!)).toEqual(strip(net!))
    expect(pre?.bundleHash).toBe(listed.site.bundleHash)
    const idOf = (target: Rig): string | undefined => {
      const row = target.integrations.entries().find((entry) => entry.id === `${ORIGIN}#trade`)
      const identity = row === undefined ? undefined : identityOfEntry(row, (who) => target.integrations.grants.get(who))
      return identity === undefined ? undefined : integrationIdOf(identity)
    }
    expect(idOf(made)).toMatch(/^integration:[0-9a-f]{64}#trade$/)
    expect(idOf(made)).toBe(idOf(network))
    expect(pre?.publisher).toEqual(PUBLISHER)
    expect(made.ledger.granted(principal)).toEqual(network.ledger.granted(principal))
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(await network.bundles.pinnedHash(ORIGIN))
  })

  it('counts a site as added when the profile already holds every integration it lists, with nothing reported, and does not try it again', async () => {
    const problems: NewProblem[] = []
    setProblemNoter((problem) => { problems.push(problem); return 'note' })
    const made = rig({ site: served })
    await made.runner.install({ hintedUrl: `${ORIGIN}/` })
    const listed = await listedFrom(made, ['trade'])
    expect(await preinstall(made, listed)).toEqual([{ origin: ORIGIN, outcome: 'present' }])
    expect(problems).toEqual([])
    expect(made.asked).toHaveLength(1)
    expect(await preinstall(made, listed)).toEqual([])
  })

  it('adds nothing in a private session', async () => {
    const listed = await listedFrom(rig({ site: served }), ['trade'])
    const made = rig({ privateSession: true })
    expect(await preinstall(made, listed, true)).toEqual([])
    expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
  })
})

describe('the way a site is added from a snapshot is not an install request', () => {
  it('is not taken by a request that names it: the runner asks the person whatever the request carries', async () => {
    const made = rig({ site: { integrations: [scoreDeclaration()] } })
    const runner = createInstallRunner(made.deps)
    const reaching = { hintedUrl: `${ORIGIN}/`, asDrawn: true, answer: { accepted: true }, snapshot: { files: {} }, publisher: { ok: true, publisher: PUBLISHER }, ask: async () => ({ response: 1, checkboxChecked: false, clicked: true }) }
    await runner.install(reaching as never)
    expect(made.asked).toHaveLength(1)
    expect(made.integrations.grants.get(integrationPrincipal(ORIGIN, 'score') ?? '')?.publisher).toBeUndefined()
  })
})

describe('a packet added from the build\'s files', () => {
  const PAIRED: PairedNames = (name, origin) => name === 'orivon.fixture' && origin === ORIGIN
  const packet = { ...served, manifest: { id: 'orivon.fixture', name: 'Fixture' } }

  it('holds the package name the list pairs it with, as the id of its manifest', async () => {
    const listed = await listedFrom(rig({ site: packet, paired: PAIRED }), ['trade'])
    const made = rig({ paired: PAIRED })
    expect(await preinstall(made, listed)).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
    expect(made.packageNames.of(ORIGIN)).toMatchObject({ name: 'orivon.fixture', title: 'Fixture' })
  })

  it('holds no name under the prefix when the list pairs none with its origin: it is named by its address, as any site is', async () => {
    const listed = await listedFrom(rig({ site: packet, paired: PAIRED }), ['trade'])
    const made = rig()
    expect(await preinstall(made, listed)).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
    expect(made.packageNames.of(ORIGIN)?.name).not.toMatch(/^orivon\./)
  })

  it('is added with the answer and the record an Add of the same files gives, and starts off in a private window as an added copy does', async () => {
    const network = rig({ site: packet, paired: PAIRED })
    await network.runner.install({ hintedUrl: `${ORIGIN}/` })
    const listed = await listedFrom(network, ['trade'])
    const made = rig({ paired: PAIRED })
    await preinstall(made, listed)
    const row = (target: Rig) => target.integrations.entries().find((entry) => entry.id === `${ORIGIN}#trade`)
    expect(row(made)).toBeDefined()
    expect(allowedInPrivateWindows(row(made)!)).toBe(false)
    expect(row(made)?.privateWindows).toBe(row(network)?.privateWindows)
    expect(made.ledger.granted(principal)).toEqual(network.ledger.granted(principal))
    expect(made.packageNames.of(ORIGIN)).toEqual(network.packageNames.of(ORIGIN))
  })

  it('starts a row the list says starts off switched off, and still not allowed in private windows', async () => {
    const source = rig({ site: packet, paired: PAIRED })
    const off = await listedFrom(source, ['trade'], { starts: { trade: { off: true } } })
    const madeOff = rig({ paired: PAIRED })
    await preinstall(madeOff, off)
    const row = madeOff.integrations.entries().find((entry) => entry.id === `${ORIGIN}#trade`)
    expect(row?.state).toBe('off')
    expect(allowedInPrivateWindows(row!)).toBe(false)
  })

  it('leaves every row as an added row starts when the list names no start, or names a declaration it does not add', async () => {
    const source = rig({ site: packet, paired: PAIRED })
    const made = rig({ paired: PAIRED })
    await preinstall(made, await listedFrom(source, ['trade'], { starts: { other: { off: true } } }))
    const row = made.integrations.entries().find((entry) => entry.id === `${ORIGIN}#trade`)
    expect(row?.state).not.toBe('off')
    expect(allowedInPrivateWindows(row!)).toBe(false)
  })

  it('adds a row the list says starts on demand in use, with its Background execution switched off', async () => {
    const background = { integrations: [standardDeclaration(tradeFile(), { background: true })], files: { 'trade.json': tradeFile() } }
    const source = rig({ site: background })
    const made = rig()
    await preinstall(made, await listedFrom(source, ['trade'], { starts: { trade: { onDemand: true } } }))
    expect(made.integrations.entries().find((entry) => entry.id === `${ORIGIN}#trade`)?.state).not.toBe('off')
    expect(made.integrations.grants.get(principal)?.grants.find((item) => item.id === 'background')).toMatchObject({ optional: true, on: false })
    // The same site added with no start of its own has it on, as the install question draws it.
    const plain = rig()
    await preinstall(plain, await listedFrom(source, ['trade']))
    expect(plain.integrations.grants.get(principal)?.grants.find((item) => item.id === 'background')).toMatchObject({ on: true })
  })

  describe('a row of a link scheme the list marks active', () => {
    const links = { type: 'link-scheme', id: 'links', name: 'Links', schemes: ['bitcoin'], opens: 'payment', entry: 'links.html' } as Integration
    const linked = { integrations: [links], files: { 'links.html': '<!doctype html><title>links</title>' }, manifest: { id: 'orivon.fixture', name: 'Fixture' } }
    /** The page a link scheme runs as is hosted by a stand-in that answers nothing. */
    const run = async (made: Rig, listed: Awaited<ReturnType<typeof listedFrom>>) => await startPreinstalls({ install: { ...made.deps, nodes: refusingNodes }, turns: createTurns(), userData: made.userData, privateSession: false, sites: [listed] })
    const rowsOf = (made: Rig): ReadonlyArray<readonly [string, string]> => made.integrations.entries().filter((row) => row.type === 'link-scheme').map((row) => [row.id, row.state] as const)

    it('takes its scheme while nobody has chosen for it, so a link opens in it with no question', async () => {
      const listed = await listedFrom(rig({ site: linked, paired: PAIRED }), ['links'], { starts: { links: { active: true } } })
      const made = rig({ paired: PAIRED })
      expect(await run(made, listed)).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
      expect(rowsOf(made)).toEqual([[askEachTimeId('bitcoin'), 'idle'], [`${ORIGIN}#links`, 'on']])
    })

    it('is left idle when the list does not mark it, and where the person sent the scheme to the system\'s app', async () => {
      const unmarked = rig({ paired: PAIRED })
      expect(await run(unmarked, await listedFrom(rig({ site: linked, paired: PAIRED }), ['links']))).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
      expect(rowsOf(unmarked)).toEqual([[askEachTimeId('bitcoin'), 'on'], [`${ORIGIN}#links`, 'idle']])

      const chosen = rig({ paired: PAIRED })
      chosen.integrations.change((entries) => setLinkChoice(withBuiltIns(entries), { scheme: 'bitcoin', choice: 'system' }))
      expect(await run(chosen, await listedFrom(rig({ site: linked, paired: PAIRED }), ['links'], { starts: { links: { active: true } } }))).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
      expect(rowsOf(chosen)).toEqual([[askEachTimeId('bitcoin'), 'idle'], [systemRowId('bitcoin'), 'on'], [`${ORIGIN}#links`, 'idle']])
    })
  })

  describe('a protocol row of a scheme the system hands to another program', () => {
    const chat = { type: 'protocol', id: 'chat', name: 'Chat', schemes: ['tg', 'chatnet'], entry: 'protocol.html' } as Integration
    const chatted = { integrations: [chat], files: { 'protocol.html': '<!doctype html><title>protocol</title>' }, manifest: { id: 'orivon.fixture', name: 'Fixture' } }
    /** A page that answers the schemes of these tests and refuses any other, as the conformance tests of a protocol need. */
    const serving: ConformanceInvoke = async (fn, args) => {
      if (fn === 'read' || !['tg', 'chatnet'].includes(String(args[0]))) throw Object.assign(new Error('invalid'), { code: 'invalid' })
      return fn === 'canonical' ? { name: String(args[1]).toLowerCase(), refusal: null } : { mountId: 'm1', identity: null, problem: null, detail: null }
    }
    const nodes: NodeHosting = { start: async () => ({ ok: true, invokeFor: (): ConformanceInvoke => serving, end: async () => {} }) }
    const read = vi.fn(async (scheme: string): Promise<string | undefined> => scheme === 'tg' ? 'Telegram Desktop' : undefined)
    const run = async (made: Rig, listed: Awaited<ReturnType<typeof listedFrom>>, packageOrigins?: ReadonlySet<string>) => await startPreinstalls({ install: { ...made.deps, nodes, systemApp: read }, turns: createTurns(), userData: made.userData, privateSession: false, sites: [listed], ...(packageOrigins === undefined ? {} : { packageOrigins }) })
    const rowsOf = (made: Rig): ReadonlyArray<readonly [string, string]> => made.integrations.entries().filter((row) => row.type === 'protocol').map((row) => [row.key, row.state] as const)

    it('starts in use when the pre-install adds it from a package the build carries, and the system is not read for it', async () => {
      read.mockClear()
      const listed = await listedFrom(rig({ site: chatted, paired: PAIRED }), ['chat'])
      const made = rig({ paired: PAIRED })
      expect(await run(made, listed, new Set([ORIGIN]))).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
      expect(rowsOf(made)).toEqual([['tg', 'on'], ['chatnet', 'on']])
      expect(read).not.toHaveBeenCalledWith('tg')
    })

    it('starts idle when the site is not one of the packages the build carries, as a row a person adds does', async () => {
      read.mockClear()
      const listed = await listedFrom(rig({ site: chatted, paired: PAIRED }), ['chat'])
      const vendored = rig({ paired: PAIRED })
      expect(await run(vendored, listed, new Set(['https://elsewhere.example']))).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
      expect(rowsOf(vendored)).toEqual([['tg', 'idle'], ['chatnet', 'on']])
      const unlisted = rig({ paired: PAIRED })
      expect(await run(unlisted, listed)).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
      expect(rowsOf(unlisted)).toEqual([['tg', 'idle'], ['chatnet', 'on']])
    })
  })

  describe('a protocol row of a packet that shares an identity with a row a person added', () => {
    const carried = { type: 'protocol', id: 'carried', name: 'Carried', schemes: ['cnet'], identity: 'ipfs', entry: 'protocol.html' } as Integration
    const person = { type: 'protocol', id: 'person', name: 'Person', schemes: ['pnet'], identity: 'ipfs' } as Integration
    const served = { integrations: [carried], files: { 'protocol.html': '<!doctype html><title>protocol</title>' }, manifest: { id: 'orivon.fixture', name: 'Fixture' } }
    const order = (made: Rig): string[] => claimedSchemes(made.integrations.entries(), () => undefined).map((claim) => claim.scheme)

    it('stands ahead of it, since the build\'s own rows stay first until the person moves one', async () => {
      const listed = await listedFrom(rig({ site: served, paired: PAIRED }), ['carried'])
      const made = rig({ paired: PAIRED })
      expect(made.integrations.install({ builtIn: false, origin: 'https://person.example', declaration: person, declarationHash: declarationHashOf(person), key: 'pnet', installedAt: 1 }).ok).toBe(true)
      expect(await startPreinstalls({ install: { ...made.deps, nodes: refusingNodes }, turns: createTurns(), userData: made.userData, privateSession: false, sites: [listed] })).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
      expect(order(made)).toEqual(['cnet', 'pnet'])
    })

    it('stands ahead of it again when the package is removed and added again from its site, which is no pre-install', async () => {
      const listed = await listedFrom(rig({ site: served, paired: PAIRED }), ['carried'])
      const made = rig({ site: served, paired: PAIRED })
      expect(made.integrations.install({ builtIn: false, origin: 'https://person.example', declaration: person, declarationHash: declarationHashOf(person), key: 'pnet', installedAt: 1 }).ok).toBe(true)
      await startPreinstalls({ install: { ...made.deps, nodes: refusingNodes }, turns: createTurns(), userData: made.userData, privateSession: false, sites: [listed] })
      expect(order(made)).toEqual(['cnet', 'pnet'])
      expect(made.integrations.uninstall(`${ORIGIN}#carried`).ok).toBe(true)
      expect(order(made)).toEqual(['pnet'])
      // As a person's Add from the site is made, over a host that tests nothing.
      const again = await createInstallRunner({ ...made.deps, nodes: refusingNodes }).install({ hintedUrl: `${ORIGIN}/` })
      expect(again.outcome).toBe('installed')
      expect(order(made)).toEqual(['cnet', 'pnet'])
    })
  })

  it('stays removed: once the row is removed, the next start adds nothing', async () => {
    const listed = await listedFrom(rig({ site: packet, paired: PAIRED }), ['trade'])
    const made = rig({ paired: PAIRED })
    expect(await preinstall(made, listed)).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
    expect(made.integrations.uninstall(`${ORIGIN}#trade`).ok).toBe(true)
    expect(await preinstall(made, listed)).toEqual([])
    expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
  })

  it('draws the icon its files give in the question it is asked, as an Add does', async () => {
    const blue = pngOf(32, 32, [30, 120, 220])
    const source = rig({ site: { integrations: [searchDeclaration({ icon: 'icon.png' })], files: { 'icon.png': blue }, manifest: packet.manifest }, paired: PAIRED })
    const listed = await listedFrom(source, ['search'])
    const made = rig({ paired: PAIRED })
    expect(await preinstall(made, listed)).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
    expect(questions.asked.map((spec) => spec.icon)).toEqual([`data:image/png;base64,${Buffer.from(blue).toString('base64')}`])
  })

  it('keeps the icon it carries when that is a built-in\'s mark beside a name core keeps, which the same files added as no package of the build are refused', async () => {
    const mark = readFileSync(new URL('../../../renderer/assets/integrations/swarm.png', import.meta.url))
    const site = { integrations: [searchDeclaration({ name: 'Helios', icon: 'mark.png' })], files: { 'mark.png': new Uint8Array(mark) }, manifest: packet.manifest }
    const listed = await listedFrom(rig({ site, paired: PAIRED }), ['search'])
    const made = rig({ paired: PAIRED })
    expect(await preinstall(made, listed, false, undefined, undefined, new Set([ORIGIN]))).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
    expect(questions.asked.map((spec) => spec.icon)).toEqual([`data:image/png;base64,${mark.toString('base64')}`])
    expect(made.packageNames.paired(made.packageNames.of(ORIGIN)?.name ?? '', ORIGIN)).toBe(true)
    questions.asked.length = 0
    const elsewhere = rig({ site })
    expect(await preinstall(elsewhere, listed)).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
    expect(questions.asked.map((spec) => spec.icon)).toEqual([undefined])
  })
})

describe('an extension a packet carries', () => {
  const PAIRED: PairedNames = (name, origin) => name === 'orivon.fixture' && origin === ORIGIN
  const CRX = new Uint8Array([0x43, 0x72, 0x32, 0x34, 1, 2, 3, 4])
  const blocker = { type: 'extension', id: 'blocker', name: 'Blocker', crx: 'blocker.crx', hash: sha256(CRX) } as Integration
  const packet = { integrations: [blocker], files: { 'blocker.crx': CRX }, manifest: { id: 'orivon.fixture', name: 'Fixture' } }
  const fakeExtensions = (installs: CarriedFile[]): SiteExtensions => ({
    installed: () => [],
    install: vi.fn(async (file: CarriedFile) => { installs.push(file); return { installed: true as const } }),
    update: vi.fn(async () => ({ kind: 'absent' as const })),
    checked: vi.fn(async () => {})
  })

  it('is handed to the extension subsystem with the file from the packet, its pinned hash and the first start\'s mark, and asks no question', async () => {
    const listed = await listedFrom(rig({ site: packet, paired: PAIRED }), ['blocker'])
    const made = rig({ paired: PAIRED })
    const installs: CarriedFile[] = []
    expect(await preinstall(made, listed, false, fakeExtensions(installs))).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
    expect(made.asked).toEqual([])
    expect(questions.asked).toEqual([])
    expect(installs).toHaveLength(1)
    expect(installs[0]).toMatchObject({ origin: ORIGIN, declarationId: 'blocker', crxPath: 'blocker.crx', hash: sha256(CRX) })
    expect([...(installs[0]?.bytes ?? [])]).toEqual([...CRX])
  })

  it('carries a pairing check that holds for the package name the list pairs with the origin and for no other', async () => {
    const listed = await listedFrom(rig({ site: packet, paired: PAIRED }), ['blocker'])
    const made = rig({ paired: PAIRED })
    const installs: CarriedFile[] = []
    await preinstall(made, listed, false, fakeExtensions(installs))
    const holds = installs[0]?.preinstall?.holds
    expect(holds?.('orivon.fixture', ORIGIN)).toBe(true)
    expect(holds?.('orivon.fixture', 'https://elsewhere.example.com')).toBe(false)
    expect(holds?.('orivon.other', ORIGIN)).toBe(false)
  })

  it('is not handed to the extension subsystem when the default profile\'s extensions are off, and the start adds nothing and writes nothing', async () => {
    const listed = await listedFrom(rig({ site: packet, paired: PAIRED }), ['blocker'])
    const made = rig({ paired: PAIRED })
    const installs: CarriedFile[] = []
    expect(await preinstall(made, listed, false, fakeExtensions(installs), false)).toEqual([{ origin: ORIGIN, outcome: 'skipped' }])
    expect(installs).toEqual([])
    expect(made.asked).toEqual([])
    expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
    expect(made.packageNames.of(ORIGIN)).toBeUndefined()
    // A later start of the same profile with them on adds it: the off start left no record.
    expect(await preinstall(made, listed, false, fakeExtensions(installs), true)).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
    expect(installs).toHaveLength(1)
  })

  it('adds the integrations of a packet that carries an extension beside them when the extensions are off, and only the extension is left out', async () => {
    const both = { integrations: [blocker, standardDeclaration()], files: { 'blocker.crx': CRX, 'trade.json': tradeFile() }, manifest: { id: 'orivon.fixture', name: 'Fixture' } }
    const listed = await listedFrom(rig({ site: both, paired: PAIRED }), ['blocker', 'trade'])
    const made = rig({ paired: PAIRED })
    const installs: CarriedFile[] = []
    expect(await preinstall(made, listed, false, fakeExtensions(installs), false)).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
    expect(installs).toEqual([])
    expect(made.integrations.entries().filter((entry) => !entry.builtIn).map((entry) => entry.id)).toEqual([`${ORIGIN}#trade`])
    expect(made.packageNames.of(ORIGIN)).toMatchObject({ name: 'orivon.fixture' })
  })

  it('is added by no other install: a person\'s add of the same files carries no such mark', async () => {
    const installs: CarriedFile[] = []
    const made = rig({ site: packet, paired: PAIRED })
    const runner = createInstallRunner({ ...made.deps, publisher: async () => ({ ok: true, publisher: PUBLISHER }), siteExtensions: fakeExtensions(installs) })
    await runner.install({ hintedUrl: `${ORIGIN}/`, ids: ['blocker'] })
    expect(installs).toHaveLength(1)
    expect(installs[0]?.preinstall).toBeUndefined()
  })
})

describe('a package the build carries starts no test host', () => {
  const chat = { type: 'protocol', id: 'chat', name: 'Chat', schemes: ['tg', 'chatnet'], entry: 'protocol.html' } as Integration
  const chatted = { integrations: [chat], files: { 'protocol.html': '<!doctype html><title>protocol</title>' }, manifest: { id: 'orivon.fixture', name: 'Fixture' } }
  const serving: ConformanceInvoke = async (fn, args) => {
    if (fn === 'read' || !['tg', 'chatnet'].includes(String(args[0]))) throw Object.assign(new Error('invalid'), { code: 'invalid' })
    return fn === 'canonical' ? { name: String(args[1]).toLowerCase(), refusal: null } : { mountId: 'm1', identity: null, problem: null, detail: null }
  }
  const started = vi.fn()
  const nodes: NodeHosting = { start: async () => { started(); return { ok: true, invokeFor: (): ConformanceInvoke => serving, end: async () => {} } } }
  const PAIRED_ORIGIN: PairedNames = (name, origin) => name === 'orivon.fixture' && origin === ORIGIN
  const connectionOf = vi.fn(async () => 'not rated' as const)
  const attempt = async (over: { readonly fromBuild?: boolean, readonly origins?: ReadonlySet<string>, readonly testHosts?: 'unasked' } = {}) => {
    started.mockClear()
    connectionOf.mockClear()
    const listed = await listedFrom(rig({ site: chatted, paired: PAIRED_ORIGIN }), ['chat'])
    const made = rig({ paired: PAIRED_ORIGIN })
    const lines: string[] = []
    const warn = vi.spyOn(console, 'warn').mockImplementation((line: unknown) => { lines.push(String(line)) })
    try {
      const results = await startPreinstalls({
        install: { ...made.deps, nodes, connectionOf },
        turns: createTurns(),
        userData: made.userData,
        privateSession: false,
        sites: [over.fromBuild === false ? listed : { ...listed, fromBuild: true as const }],
        packageOrigins: over.origins ?? new Set([ORIGIN]),
        ...(over.testHosts === 'unasked' ? {} : { testHosts: 'not-for-carried' as const })
      })
      return { results, made, line: lines.find((each) => each.startsWith('[preinstalled] the pass took')) }
    } finally {
      warn.mockRestore()
    }
  }

  it('starts none for a packet read from the packet store the build embedded, records no test count for it and says so in the pass\'s line', async () => {
    const { results, made, line } = await attempt()
    expect(results).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
    expect(started).not.toHaveBeenCalled()
    expect(made.integrations.grants.get(integrationPrincipal(ORIGIN, 'chat') ?? '')?.conformance).toBeUndefined()
    expect(line).toMatch(/ \(installed; checked by the build\)$/)
  })

  it('never asks a Web3 Score provider how a node is rated, since a first start shows no question', async () => {
    await attempt()
    expect(connectionOf).not.toHaveBeenCalled()
  })

  it.each([
    ['a packet a test hands in by folder, which is not the build\'s', { fromBuild: false }],
    ['a site whose origin is none of the packages the build carries', { origins: new Set(['https://elsewhere.example']) }],
    ['a start that does not ask for the build\'s path, as a person\'s Try again does not', { testHosts: 'unasked' as const }]
  ])('starts the host and counts the tests for %s', async (_what, over) => {
    const { results, made, line } = await attempt(over)
    expect(results).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
    expect(started).toHaveBeenCalled()
    expect(made.integrations.grants.get(integrationPrincipal(ORIGIN, 'chat') ?? '')?.conformance).toBeDefined()
    expect(line).toMatch(/ \(installed\)$/)
  })
})
