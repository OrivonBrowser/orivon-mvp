// A standard installed or removed while Orivon runs changes what the rules read: an integration is held to them again once the change has settled, the principals the start
// left unstarted stay as they were, and no principal is newly refused a start.
import { afterEach, describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { createLiveRegistry } from '../../standards/live-registry.js'
import { recheckWhenStandardsChange } from '../rules-at-start.js'
import { MODULES, withUses } from './plan-support.js'
import { createRig } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { ORIGIN, grantFor, installed, nodeDeclaration } from './support.js'

const rigs: Rig[] = []
afterEach(() => {
  for (const made of rigs.splice(0)) made.dispose()
  setProblemNoter(() => undefined)
})

const PRINCIPAL = integrationPrincipal(ORIGIN, 'price') ?? ''
const LIST = 'LIST_0_1@bisq.eth'
const BISQ = { official: false, host: 'https://bisq.eth' } as const

/** A node that answers prices and holds, from before its code had a definition, a grant of a code a third party defines: an Address list the rules refuse it. */
function world (provides: readonly string[] = ['ETH_PRICE_0_1'], reading: { failing?: boolean } = {}) {
  const made = createRig()
  rigs.push(made)
  const declaration = { ...withUses(nodeDeclaration('price', provides), { code: LIST, optional: true }), capabilities: {} }
  expect(made.integrations.install(installed(declaration, provides[0] as string)).ok).toBe(true)
  made.integrations.grants.put(grantFor(declaration, ORIGIN, { uses: [{ code: LIST, groups: ['main'] }] }))
  made.ledger.grant(PRINCIPAL, LIST, ['main'], { duration: 'remembered', askedAtInstall: true })
  const live = createLiveRegistry()
  const refused: string[] = []
  const notRegistered = new Set<string>()
  const waiting: Array<() => void> = []
  const logged: string[] = []
  const integrations = { entries: () => { if (reading.failing === true) throw new Error('the registry could not be read'); return made.integrations.entries() }, grants: made.integrations.grants, change: made.integrations.change, privateSession: false }
  recheckWhenStandardsChange({ integrations, standards: { view: live.view }, use: made.use, refuseStarts: (principal) => refused.push(principal), notRegistered, onChange: live.onChange, later: (run) => waiting.push(run), log: (message) => logged.push(message) })
  const settle = (): void => { for (const run of waiting.splice(0)) run() }
  return { made, live, refused, notRegistered, settle, logged }
}

describe('a standard installed while Orivon runs', () => {
  it('has the grants held on its code judged once the change settles, and judges them once for a burst of changes', () => {
    const { made, live, settle } = world()
    expect(made.ledger.has(PRINCIPAL, LIST, 'main')).toBe(true)
    expect(live.install(MODULES.address, BISQ).ok).toBe(true)
    expect(live.install(MODULES.read, BISQ).ok).toBe(true)
    // Nothing is judged before the change has settled, so a standard replaced in two steps is not read between them.
    expect(made.ledger.has(PRINCIPAL, LIST, 'main')).toBe(true)
    settle()
    expect(made.ledger.has(PRINCIPAL, LIST, 'main')).toBe(false)
    expect(made.integrations.grants.get(PRINCIPAL)?.uses).toEqual([{ code: LIST, groups: [] }])
  })

  it('leaves what the start left unstarted as it was, and refuses no start now', () => {
    const { made, live, refused, notRegistered, settle } = world(['QUOTE_0_1@bisq.eth'])
    notRegistered.add(PRINCIPAL)
    live.install(MODULES.address, BISQ)
    settle()
    expect(made.ledger.has(PRINCIPAL, LIST, 'main')).toBe(true)
    // A provided code that loses its definition in the run is not newly refused a start: the router answers no call of a code the browser does not define.
    const other = world(['QUOTE_0_1@bisq.eth'])
    other.live.install(MODULES.address, BISQ)
    other.settle()
    expect(other.refused).toEqual([])
    expect(refused).toEqual([])
  })

  it('that makes the check throw is logged and reported and never escapes the deferred run, and the next change is judged again', () => {
    const reading = { failing: true }
    const { made, live, settle, logged } = world(['ETH_PRICE_0_1'], reading)
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return undefined })
    live.install(MODULES.address, BISQ)
    expect(() => { settle() }).not.toThrow()
    expect(logged.join('\n')).toContain('the registry could not be read')
    expect(noted).toHaveLength(1)
    expect(noted[0]).toMatchObject({ area: 'integration', code: 'rule-recheck-failed' })
    expect(noted[0]?.detail).toContain('the registry could not be read')
    // The grant stays held for now; the next change that settles, with the registry readable, judges it.
    expect(made.ledger.has(PRINCIPAL, LIST, 'main')).toBe(true)
    reading.failing = false
    live.install(MODULES.read, BISQ)
    settle()
    expect(made.ledger.has(PRINCIPAL, LIST, 'main')).toBe(false)
  })

  it('judges a running integration whose provided code lost its definition as one that answers others, so a use that gets its definition later is judged', () => {
    const { made, live, settle } = world(['QUOTE_0_1@bisq.eth'])
    // It was started while its code was defined, and holds a grant of a code nothing defines yet.
    expect(live.install(MODULES.read, BISQ).ok).toBe(true)
    settle()
    expect(made.ledger.has(PRINCIPAL, LIST, 'main')).toBe(true)
    expect(live.uninstall('QUOTE_0_1@bisq.eth', BISQ)).toBe(true)
    settle()
    expect(made.ledger.has(PRINCIPAL, LIST, 'main')).toBe(true)
    // The definition of the code it uses comes second: a provider of a code with no definition counts as one that others may call, so an address list is refused it.
    expect(live.install(MODULES.address, BISQ).ok).toBe(true)
    settle()
    expect(made.ledger.has(PRINCIPAL, LIST, 'main')).toBe(false)
    expect(made.integrations.grants.get(PRINCIPAL)?.uses).toEqual([{ code: LIST, groups: [] }])
  })
})
