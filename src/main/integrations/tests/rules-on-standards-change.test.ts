// A standard installed or removed while Orivon runs changes what the rules read: an integration is held to them again once the change has settled, the principals the start
// left unstarted stay as they were, and no principal is newly refused a start.
import { afterEach, describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { createLiveRegistry } from '../../standards/live-registry.js'
import { recheckWhenStandardsChange } from '../rules-at-start.js'
import { MODULES, withUses } from './plan-support.js'
import { createRig } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { ORIGIN, grantFor, installed, nodeDeclaration } from './support.js'

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

const PRINCIPAL = integrationPrincipal(ORIGIN, 'price') ?? ''
const LIST = 'LIST_0_1@bisq.eth'
const BISQ = { official: false, host: 'https://bisq.eth' } as const

/** A node that answers prices and holds, from before its code had a definition, a grant of a code a third party defines: an Address list the rules refuse it. */
function world (provides: readonly string[] = ['ETH_PRICE_0_1']) {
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
  recheckWhenStandardsChange({ integrations: made.integrations, standards: { view: live.view }, use: made.use, refuseStarts: (principal) => refused.push(principal), notRegistered, onChange: live.onChange, later: (run) => waiting.push(run), log: () => {} })
  const settle = (): void => { for (const run of waiting.splice(0)) run() }
  return { made, live, refused, notRegistered, settle }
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
})
