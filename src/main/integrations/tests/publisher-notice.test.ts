// An install whose site has no proven publisher adds the integrations and holds them off: the person is told so when it happens, and a report says a standard waits, not that it was switched off.
import { afterEach, describe, expect, it } from 'vitest'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import { standardSwitchOf } from '../../standards/standard-switch.js'
import type { QuestionSpec } from '../../shell/question/question-spec.js'
import { ORIGIN, TRADE, createRig, searchDeclaration, standardDeclaration, tradeFile } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { ALICE, ens, updatesRig } from './updates-rig.js'

const rigs: Rig[] = []
afterEach(() => { setProblemNoter(() => undefined); for (const made of rigs.splice(0)) made.dispose() })

const UNPROVEN = { ok: false, reason: 'the records of app.example.com were not proven by a node' } as const
const notices = (made: Rig): QuestionSpec[] => made.asked.filter((spec) => spec.kind === 'notice')

function site (): Rig {
  const file = tradeFile()
  const made = createRig({ site: { integrations: [standardDeclaration(file), searchDeclaration()], files: { 'trade.json': file } } })
  rigs.push(made)
  return made
}

describe('an install whose publisher could not be proven', () => {
  it('tells the person that what was added is off, what it is and where to accept its publisher', async () => {
    const made = site()
    const { runner, publishes } = updatesRig(made)
    publishes(UNPROVEN)
    expect(await runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    expect(made.integrations.entries().filter((entry) => !entry.builtIn).map((entry) => entry.state)).toEqual(['off', 'off'])
    const names = made.site.integrations.map((declaration) => declaration.name)
    expect(notices(made)).toHaveLength(1)
    expect(notices(made)[0]).toMatchObject({ title: 'Added, but not on yet', buttons: ['OK'] })
    for (const name of names) expect(notices(made)[0]?.message).toContain(name)
    expect(notices(made)[0]?.message).toMatch(/could not prove who publishes .*app\.example\.com.*Available networks.*Review/)
  })

  it('tells nothing when the publisher was proven, or when the person added nothing', async () => {
    const proven = site()
    const first = updatesRig(proven)
    first.publishes(ens(ALICE))
    expect(await first.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    expect(notices(proven)).toEqual([])
    const declined = site()
    declined.script.press = 0
    const second = updatesRig(declined)
    second.publishes(UNPROVEN)
    expect(await second.runner.install({ hintedUrl: ORIGIN })).toEqual({ outcome: 'cancelled' })
    expect(notices(declined)).toEqual([])
  })

  it('is told in a report as a standard that waits for the person, and as switched off only once they switched it off', async () => {
    const problems: NewProblem[] = []
    setProblemNoter((problem) => { problems.push(problem) })
    const made = site()
    const { runner, updates, publishes } = updatesRig(made)
    publishes(UNPROVEN)
    await runner.install({ hintedUrl: ORIGIN })
    const held = standardSwitchOf(() => made.integrations)
    expect(held.isOn(TRADE)).toBe(false)
    held.refused?.(TRADE)
    expect(problems.filter((problem) => problem.area === 'standards').map((problem) => problem.code)).toEqual(['standard-waits'])
    publishes(ens(ALICE))
    made.script.press = 1
    expect(await updates.review(`${ORIGIN}#trade`)).toEqual({ outcome: 'accepted' })
    expect(held.isOn(TRADE)).toBe(true)
  })
})
