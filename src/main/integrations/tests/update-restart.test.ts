import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { conformanceStandIn } from '../../dev/dev-integration-calls.js'
import { LATER, RESTART_NOW } from '../restart-offer.js'
import { ORIGIN, createRig, pressed, searchDeclaration, standardDeclaration, tradeFile } from './install-rig.js'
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
    expect(made.integrations.entries().filter((entry) => entry.key === '.bonk' && !entry.builtIn)).toHaveLength(1)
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

describe('an install that asks the update first', () => {
  it('offers the restart for the namespace the update added once the install has finished, together with its own', async () => {
    const trade = tradeFile()
    const swap = tradeFile('SWAP_0_1')
    const swapDeclaration = standardDeclaration(swap, { id: 'swap', name: 'Swap', code: (JSON.parse(swap) as { code: string }).code, module: 'swap.json' })
    const old = { 'resolver.html': files['resolver.html'], 'trade.json': trade }
    const made = start({ site: { integrations: [resolver('.sol'), standardDeclaration(trade)], files: old } })
    expect(await updatesRig(made, { skipRunnableGate: true, invokeFor: conformanceStandIn(made.registry.view) }).runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    made.asked.length = 0
    made.serve({ version: '2.0.0', integrations: [resolver('.sol', '.bonk'), standardDeclaration(trade), swapDeclaration], files: { ...old, 'resolver.html': '<!doctype html><title>resolver 2</title>', 'swap.json': swap } })
    const order: string[] = []
    const ask: typeof made.deps.ask = async (caller, spec, signal) => {
      order.push(spec.buttons[0] === 'Later' ? 'restart' : spec.title ?? '')
      return spec.buttons[0] === 'Later' ? pressed(LATER) : await made.deps.ask(caller, spec, signal)
    }
    const up = updatesRig(made, { ask, restartOffer: { routed: () => false, restart: vi.fn() }, skipRunnableGate: true, invokeFor: conformanceStandIn(made.registry.view) })

    const result = await up.runner.install({ hintedUrl: ORIGIN, ids: ['swap'] })

    expect(result).toMatchObject({ outcome: 'installed', restartFor: ['.bonk'] })
    expect(order.at(-1)).toBe('restart')
    expect(order.filter((entry) => entry === 'restart')).toHaveLength(1)
    expect(order.indexOf('restart')).toBeGreaterThan(order.findIndex((entry) => entry.startsWith('Add')))
  })
})
