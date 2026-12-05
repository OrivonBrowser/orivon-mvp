// A standard that refuses a use takes the group from the ledger at once, and the give-back waits for the hold on the registry to end. A quit inside the hold loses that pass: what the next start
// finds is a ledger that lacks a group the record still lists. These say what that start does about it.
import { afterEach, describe, expect, it } from 'vitest'
import { createUseCapability } from '../../../broker/capabilities/use.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import { createLiveRegistry } from '../../standards/live-registry.js'
import { recheckInstalledRules, recheckWhenStandardsChange } from '../rules-at-start.js'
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

describe('a quit inside the hold on the registry', () => {
  /** An integration that holds a grant of an Address list the rules refuse it once a standard defines it, and the change that takes the group at once and is then taken back, with the browser quitting before the hold ends. */
  function quitInsideTheHold () {
    const made = createRig()
    rigs.push(made)
    const declaration = { ...withUses(nodeDeclaration('price', ['ETH_PRICE_0_1']), { code: LIST, optional: true }), capabilities: {} }
    expect(made.integrations.install(installed(declaration, 'ETH_PRICE_0_1')).ok).toBe(true)
    made.integrations.grants.put(grantFor(declaration, ORIGIN, { uses: [{ code: LIST, groups: ['main'] }] }))
    made.ledger.grant(PRINCIPAL, LIST, ['main'], { duration: 'remembered', askedAtInstall: true })
    const live = createLiveRegistry()
    const rules = { integrations: { entries: made.integrations.entries, grants: made.integrations.grants, change: made.integrations.change, privateSession: false }, standards: { view: live.view }, use: made.use, refuseStarts: () => {}, endHost: () => {}, log: () => {} }
    const waiting: Array<() => void> = []
    recheckWhenStandardsChange({ ...rules, notRegistered: new Set(), onChange: live.onChange, later: (run) => waiting.push(run), whenFree: (run) => { live.whenFree(run) } })
    live.hold()
    expect(live.install(MODULES.address, BISQ).ok).toBe(true)
    expect(made.ledger.has(PRINCIPAL, LIST, 'main')).toBe(false)
    expect(live.uninstall(LIST, BISQ)).toBe(true)
    // The deferred pass is started and waits for the hold; the browser quits before the hold ends, so nothing gave the group back.
    for (const run of waiting.splice(0)) run()
    return { made, rules, calling: createUseCapability({ ledger: made.ledger, standards: live.view, now: () => 1000, canonical: (origin) => origin }) }
  }

  it('leaves the group off in the ledger, and the next start does not give it back: a call is refused, not allowed by what the record lists', () => {
    const { made, rules, calling } = quitInsideTheHold()
    expect(made.integrations.grants.get(PRINCIPAL)?.uses).toEqual([{ code: LIST, groups: ['main'] }])
    // The next start, over the same stores, with the standards as they are (the one that refused the use is gone).
    recheckInstalledRules({ ...rules })
    expect(made.ledger.has(PRINCIPAL, LIST, 'main')).toBe(false)
    expect(() => { calling.authorizePrincipal(PRINCIPAL, LIST, 'act', []).release() }).toThrow(/not granted/)
  })

  it('does not take the record into line with the ledger at that start: the record still lists the group, which the person grants again', () => {
    const { made, rules } = quitInsideTheHold()
    recheckInstalledRules({ ...rules })
    expect(made.integrations.grants.get(PRINCIPAL)?.uses).toEqual([{ code: LIST, groups: ['main'] }])
  })
})
