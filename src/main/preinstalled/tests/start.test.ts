// The pre-install over the real install runner, the real registry, grant store and bundle store, and a site served from a snapshot.
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { allowedInPrivateWindows } from '../../../integrations/registry-model.js'
import type { PairedNames } from '../../../integrations/package-name.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { integrationIdOf } from '../../../trust/integration-subject.js'
import { identityOfEntry } from '../../integrations/integration-verdicts.js'
import { createInstallRunner } from '../../integrations/install-runner.js'
import { createTurns } from '../../integrations/turns.js'
import { pngOf } from '../../integrations/tests/icon-fixtures.js'
import { ORIGIN, createRig, scoreDeclaration, searchDeclaration, standardDeclaration, tradeFile } from '../../integrations/tests/install-rig.js'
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

const rigs: Rig[] = []
afterEach(() => {
  for (const made of rigs.splice(0)) made.dispose()
  questions.asked.length = 0
  setProblemNoter(() => undefined)
})
const rig = (...args: Parameters<typeof createRig>): Rig => { const made = createRig(...args); rigs.push(made); return made }
const served = { integrations: [standardDeclaration()], files: { 'trade.json': tradeFile() } }
const principal = integrationPrincipal(ORIGIN, 'trade') ?? ''

async function preinstall (made: Rig, listed: Awaited<ReturnType<typeof listedFrom>>, privateSession = false) {
  return await startPreinstalls({ install: made.deps, turns: createTurns(), userData: made.userData, privateSession, sites: [listed] })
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

  it('keeps the icon it carries when that is a built-in\'s mark beside a name core keeps, which the same files added from an origin the list does not pair are refused', async () => {
    const mark = readFileSync(new URL('../../../renderer/assets/integrations/helios.png', import.meta.url))
    const site = { integrations: [searchDeclaration({ name: 'Helios', icon: 'mark.png' })], files: { 'mark.png': new Uint8Array(mark) }, manifest: packet.manifest }
    const listed = await listedFrom(rig({ site, paired: PAIRED }), ['search'])
    const made = rig({ paired: PAIRED })
    expect(await preinstall(made, listed)).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
    expect(questions.asked.map((spec) => spec.icon)).toEqual([`data:image/png;base64,${mark.toString('base64')}`])
    expect(made.packageNames.paired(made.packageNames.of(ORIGIN)?.name ?? '', ORIGIN)).toBe(true)
    questions.asked.length = 0
    const elsewhere = rig({ site })
    expect(await preinstall(elsewhere, listed)).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
    expect(questions.asked.map((spec) => spec.icon)).toEqual([undefined])
  })
})
