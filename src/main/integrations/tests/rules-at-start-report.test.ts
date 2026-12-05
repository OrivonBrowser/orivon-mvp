// What the log and a report say of a start's judgement is true when it is read: made after the change it describes, with its result, and made only when the pass took or tried something.
import { afterEach, describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { recheckInstalledRules } from '../rules-at-start.js'
import { withUses } from './plan-support.js'
import { createRig } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { ORIGIN, grantFor, installed, nodeDeclaration } from './support.js'

const rigs: Rig[] = []
afterEach(() => {
  for (const made of rigs.splice(0)) made.dispose()
  setProblemNoter(() => undefined)
})

const ADDRESS_GROUPS = ['addresses', 'sign', 'series', 'plan']
const PRINCIPAL = integrationPrincipal(ORIGIN, 'price') ?? ''

/** A node that holds an address group a rule refuses it and cannot do without. */
function world () {
  const made = createRig()
  rigs.push(made)
  const declaration = { ...withUses(nodeDeclaration('price', ['ETH_PRICE_0_1']), 'ETH_0_1'), capabilities: {} }
  expect(made.integrations.install(installed(declaration, 'ETH_PRICE_0_1')).ok).toBe(true)
  made.integrations.grants.put(grantFor(declaration, ORIGIN, { uses: [{ code: 'ETH_0_1', groups: ADDRESS_GROUPS }] }))
  made.ledger.grant(PRINCIPAL, 'ETH_0_1', ADDRESS_GROUPS, { duration: 'remembered', askedAtInstall: true })
  const noted: NewProblem[] = []
  const logged: string[] = []
  setProblemNoter((problem) => { noted.push(problem); return undefined })
  const run = (change: typeof made.integrations.change = made.integrations.change): ReturnType<typeof recheckInstalledRules> =>
    recheckInstalledRules({ integrations: { entries: () => made.integrations.entries(), grants: made.integrations.grants, change, privateSession: false }, standards: { view: made.registry.view }, use: made.use, refuseStarts: () => {}, log: (message) => logged.push(message) })
  return { made, noted, logged, run }
}

describe('what a start says of the integrations it held to the rules', () => {
  it('says the row was turned off only after the change was made', () => {
    const { made, noted, run } = world()
    let notedWhenChanged = -1
    run((edit) => {
      notedWhenChanged = noted.length
      return made.integrations.change(edit)
    })
    expect(notedWhenChanged).toBe(0)
    expect(noted).toHaveLength(1)
    expect((noted[0]?.detail ?? '').split('\n')).toContain('turned off')
  })

  it('says the row could not be turned off, with the reason, when the change failed, and not that it was', () => {
    const { noted, logged, run } = world()
    const { refusals } = run(() => ({ ok: false, reason: 'not-saved' }))
    expect(refusals[0]).toMatchObject({ turnedOff: false, turnOffFailed: 'not-saved' })
    expect(noted).toHaveLength(1)
    expect((noted[0]?.detail ?? '').split('\n')).not.toContain('turned off')
    expect(noted[0]?.detail).toContain('could not be turned off: not-saved')
    expect(logged.join('\n')).not.toContain('It is turned off')
    expect(logged.join('\n')).toContain('could not be turned off')
  })

  it('makes no new report line for a refusal it took before: nothing was held, nothing was taken, and the row was already off', () => {
    const { made, noted, logged, run } = world()
    run()
    expect(noted).toHaveLength(1)
    const lines = logged.length
    expect(made.integrations.entries().find((entry) => entry.principal === PRINCIPAL)?.state).toBe('off')
    // A standard changes later and the pass runs again: the refusal is still found, and says nothing.
    expect(run().refusals).toHaveLength(1)
    expect(noted).toHaveLength(1)
    expect(logged).toHaveLength(lines)
  })
})
