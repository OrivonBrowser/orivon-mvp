// The pre-install over the real install runner, the real registry, grant store and bundle store, and a site served from a snapshot.
import { afterEach, describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { integrationIdOf } from '../../../trust/integration-subject.js'
import { identityOfEntry } from '../../integrations/integration-verdicts.js'
import { createInstallRunner } from '../../integrations/install-runner.js'
import { createTurns } from '../../integrations/turns.js'
import { ORIGIN, createRig, scoreDeclaration, standardDeclaration, tradeFile } from '../../integrations/tests/install-rig.js'
import type { Rig } from '../../integrations/tests/install-rig.js'
import { startPreinstalls } from '../start.js'
import { PUBLISHER, listedFrom } from './site-fixture.js'

const rigs: Rig[] = []
afterEach(() => {
  for (const made of rigs.splice(0)) made.dispose()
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

  it('is refused by the checks a person\'s add meets, reported at each try, and tried again at the next start until it has had three', async () => {
    const problems: NewProblem[] = []
    setProblemNoter((problem) => { problems.push(problem); return 'note' })
    const made = rig({ site: served })
    await made.runner.install({ hintedUrl: `${ORIGIN}/` })
    const listed = await listedFrom(made, ['trade'])
    const refused = [{ origin: ORIGIN, outcome: 'refused-already-added' }]
    expect(await preinstall(made, listed)).toEqual(refused)
    expect(await preinstall(made, listed)).toEqual(refused)
    expect(await preinstall(made, listed)).toEqual(refused)
    expect(problems.map((problem) => problem.code)).toEqual(Array(3).fill('preinstall-refused:already-added') as string[])
    expect(problems.at(-1)?.detail).toContain('will not be tried again')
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
