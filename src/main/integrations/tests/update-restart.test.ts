import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { conformanceStandIn } from '../../dev/dev-integration-calls.js'
import { LATER, RESTART_NOW } from '../restart-offer.js'
import { ORIGIN, createRig, pressed, searchDeclaration } from './install-rig.js'
import type { Rig } from './install-rig.js'
import type { QuestionSpec } from '../../shell/question/question-spec.js'
import { updatesRig } from './updates-rig.js'

const rigs: Rig[] = []
const start = (...args: Parameters<typeof createRig>): Rig => { const made = createRig(...args); rigs.push(made); return made }
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

const resolver = (...namespaces: string[]): Integration => ({ type: 'name-resolution', id: 'sol', name: 'Sol names', namespaces, entry: 'resolver.html' }) as Integration
const files = { 'resolver.html': '<!doctype html><title>resolver</title>' }

/** The resolver added for `.sol`, then the site serving `next`; the restart question is answered with `answer`. */
async function installedThenServing (next: readonly Integration[], answer: number, routed: (namespace: string) => boolean = () => false) {
  const made = start({ site: { integrations: [resolver('.sol'), searchDeclaration()], files } })
  expect(await updatesRig(made, { skipRunnableGate: true, invokeFor: conformanceStandIn(made.registry.view) }).runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
  made.asked.length = 0
  made.serve({ version: '2.0.0', integrations: next, files })
  const restart = vi.fn()
  const invokeFor = conformanceStandIn(made.registry.view)
  const restarts: QuestionSpec[] = []
  const ask: typeof made.deps.ask = async (caller, spec, signal) => {
    if (spec.buttons[0] !== 'Later') return await made.deps.ask(caller, spec, signal)
    restarts.push(spec)
    return pressed(answer)
  }
  return { made, restart, restarts, up: updatesRig(made, { ask, restartOffer: { routed, restart }, skipRunnableGate: true, invokeFor }) }
}

describe('an update that gives a name resolver another namespace', () => {
  const widened = [resolver('.sol', '.bonk'), searchDeclaration()]

  it('offers a restart for the namespace it added, and restarts when Restart now is pressed', async () => {
    const { restart, restarts, up } = await installedThenServing(widened, RESTART_NOW)
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated', restartFor: ['.bonk'] })
    expect(restarts.map((question) => question.message)).toEqual(['Restart Orivon to open .bonk names.'])
    expect(restart).toHaveBeenCalledTimes(1)
  })

  it('keeps what it moved when the person says Later, and restarts nothing', async () => {
    const { made, restart, up } = await installedThenServing(widened, LATER)
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated', restartFor: ['.bonk'] })
    expect(made.integrations.entries().filter((entry) => entry.key === '.bonk')).toHaveLength(1)
    expect(restart).not.toHaveBeenCalled()
  })

  it('offers nothing for a namespace this run routes already, nor for one that did not change', async () => {
    const routed = await installedThenServing(widened, RESTART_NOW, (namespace) => namespace === '.bonk')
    expect(await routed.up.updates.check(ORIGIN)).toEqual({ outcome: 'updated', ids: expect.any(Array), bundleHash: expect.any(String) })
    expect(routed.restarts).toEqual([])
    expect(routed.restart).not.toHaveBeenCalled()
    const same = await installedThenServing([resolver('.sol'), searchDeclaration({ background: true })], RESTART_NOW)
    expect(await same.up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
    expect(same.restarts).toEqual([])
    expect(same.restart).not.toHaveBeenCalled()
  })

  it('offers nothing in a build that cannot restart', async () => {
    const { made, restarts } = await installedThenServing(widened, RESTART_NOW)
    const plain = updatesRig(made, { skipRunnableGate: true, invokeFor: conformanceStandIn(made.registry.view) })
    expect(await plain.updates.check(ORIGIN)).not.toHaveProperty('restartFor')
    expect(restarts).toEqual([])
  })
})
