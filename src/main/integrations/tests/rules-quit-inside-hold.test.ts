// A standard that refuses a use takes the group from the ledger at once, and the give-back waits for the hold on the registry to end. A quit inside the hold loses that pass: what the next start
// finds is a ledger that lacks a group the record still lists. That start does not give the group back, since the ledger lost the daily limit the person set and a group that comes back with none is worse
// than one that has to be given again: it takes the group out of the record, so the entry shows it off, and says so in the log and the report, by code and count. A call of it is refused as not granted.
// Giving back what the lost pass took would need the pass to save each group and its limit, and the next start to read them.
import { afterEach, describe, expect, it } from 'vitest'
import { createUseCapability } from '../../../broker/capabilities/use.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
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

  it('takes the group out of the record at that start, so the entry shows it off and not on with the limit gone', () => {
    const { made, rules } = quitInsideTheHold()
    recheckInstalledRules({ ...rules })
    expect(made.integrations.grants.get(PRINCIPAL)?.uses).toEqual([{ code: LIST, groups: [] }])
  })

  it('says in the log and the report, by code and count, which group the record lists and the ledger lacks, and the report names the integration as its row does', () => {
    const { rules } = quitInsideTheHold()
    const lines: string[] = []
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return undefined })
    recheckInstalledRules({ ...rules, log: (line) => { lines.push(line) } })
    expect(lines.filter((line) => line.includes('its record listed groups the browser does not hold'))).toEqual([`[integrations] ${PRINCIPAL}: its record listed groups the browser does not hold, and the daily limit set for each is gone, so each is now switched off and has to be switched on again: ${LIST} (1)`])
    expect(noted).toHaveLength(1)
    expect(noted[0]).toMatchObject({ area: 'integration', code: 'listed-groups-not-held', detail: `principal ${PRINCIPAL}\n${LIST} (1)` })
  })

  it('writes the integration as its kind and a hash of the run in a private session, never the site that offered it', () => {
    const { rules } = quitInsideTheHold()
    const lines: string[] = []
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return undefined })
    recheckInstalledRules({ ...rules, integrations: { ...rules.integrations, privateSession: true }, log: (line) => { lines.push(line) } })
    expect(lines.filter((line) => line.includes('its record listed groups'))).toHaveLength(1)
    expect(JSON.stringify([lines, noted])).not.toContain('site.example')
    // The code's own host is a site's name too: it is written as a mask.
    expect(JSON.stringify([lines, noted])).not.toContain('bisq.eth')
    expect(lines.join('\n')).toContain('LIST_0_1@')
    expect(noted[0]?.detail).toMatch(/^principal integration [0-9a-f]{8}\n/)
  })

  it('says nothing when the ledger holds every group the record lists', () => {
    const { made, rules } = quitInsideTheHold()
    made.ledger.grant(PRINCIPAL, LIST, ['main'], { duration: 'remembered', askedAtInstall: true })
    const lines: string[] = []
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return undefined })
    recheckInstalledRules({ ...rules, log: (line) => { lines.push(line) } })
    expect(lines.filter((line) => line.includes('its record listed groups'))).toEqual([])
    expect(noted.filter((problem) => problem.code === 'listed-groups-not-held')).toEqual([])
  })

  it('says nothing during the run, where the pass that gives back is still to come', () => {
    const { rules } = quitInsideTheHold()
    const lines: string[] = []
    recheckInstalledRules({ ...rules, leftAlone: new Set(), log: (line) => { lines.push(line) } })
    expect(lines.filter((line) => line.includes('its record listed groups'))).toEqual([])
  })
})
