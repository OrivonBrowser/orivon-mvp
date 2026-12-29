// A start in a private session writes no site into its log or its report: every principal a line names is its kind and the hash of the run, the addresses a line quotes are cut, and a standard code's host is
// written as a mask. A refused group whose revoke threw is the one the next start takes again, so it is never counted as a group the ledger lacks.
import { afterEach, describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { recheckInstalledRules } from '../rules-at-start.js'
import { MODULES, standardsWith, withUses } from './plan-support.js'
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
const LABELLED = /integration [0-9a-f]{8}/

/** An installed integration that holds a use of ETH_0_1 the rules refuse it, and what a start of it said. */
function refusedUse (privateSession: boolean, over: { putFails?: boolean, revokeThrows?: boolean } = {}) {
  const made = createRig()
  rigs.push(made)
  const declaration = { ...withUses(nodeDeclaration('price', ['ETH_PRICE_0_1']), 'ETH_0_1'), capabilities: {} }
  expect(made.integrations.install(installed(declaration, 'ETH_PRICE_0_1')).ok).toBe(true)
  made.integrations.grants.put(grantFor(declaration, ORIGIN, { uses: [{ code: 'ETH_0_1', groups: ADDRESS_GROUPS }] }))
  made.ledger.grant(PRINCIPAL, 'ETH_0_1', ADDRESS_GROUPS, { duration: 'remembered', askedAtInstall: true })
  const lines: string[] = []
  const noted: NewProblem[] = []
  setProblemNoter((problem) => { noted.push(problem); return undefined })
  const grants = over.putFails === true ? { get: (principal: string) => made.integrations.grants.get(principal as never), put: () => { throw new Error('the disk refused') } } : made.integrations.grants
  // The ledger deletes a row in memory and then fails to save it: the take throws with the row gone.
  const use = over.revokeThrows === true ? { ...made.use, revokePrincipal: (...args: Parameters<typeof made.use.revokePrincipal>) => { made.use.revokePrincipal(...args); throw new Error('the ledger refused to save') } } : made.use
  const run = (): ReturnType<typeof recheckInstalledRules> => recheckInstalledRules({
    integrations: { entries: () => made.integrations.entries(), grants: grants as never, change: made.integrations.change, privateSession },
    standards: { view: made.registry.view },
    use,
    refuseStarts: () => {},
    log: (message) => lines.push(message)
  })
  return { made, run, lines, noted }
}

describe('a start in a private session', () => {
  it('names the integration by its kind and a hash in every line it writes about a refused use, and in the report', () => {
    const { run, lines, noted } = refusedUse(true, { putFails: true })
    run()
    expect(lines.length).toBeGreaterThan(2)
    expect(lines.join('\n')).toContain('the record of integration')
    expect(lines.join('\n')).toContain('is not started in this private window')
    expect(JSON.stringify([lines, noted])).not.toContain('site.example')
    expect(lines.every((line) => !line.includes(PRINCIPAL))).toBe(true)
    expect(noted.some((problem) => LABELLED.test(problem.detail ?? ''))).toBe(true)
  })

  it('names the integration as it is in any other session', () => {
    const { run, lines, noted } = refusedUse(false, { putFails: true })
    run()
    expect(lines.join('\n')).toContain(`the record of ${PRINCIPAL} was not changed`)
    expect(noted.some((problem) => (problem.detail ?? '').includes(`principal ${PRINCIPAL}`))).toBe(true)
  })

  it('names no site where a code it provides has no definition: the line and the report say the integration by its label', () => {
    const made = createRig()
    rigs.push(made)
    const declaration = { ...withUses(nodeDeclaration('price', ['QUOTE_0_1@bisq.eth']), 'ETH_0_1'), capabilities: {} }
    expect(made.integrations.install(installed(declaration, 'QUOTE_0_1@bisq.eth')).ok).toBe(true)
    made.integrations.grants.put(grantFor(declaration, ORIGIN, { uses: [{ code: 'ETH_0_1', groups: ADDRESS_GROUPS }] }))
    const lines: string[] = []
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return undefined })
    recheckInstalledRules({ integrations: { entries: () => made.integrations.entries(), grants: made.integrations.grants, change: made.integrations.change, privateSession: true }, standards: standardsWith([]), use: made.use, refuseStarts: () => {}, log: (message) => lines.push(message) })
    expect(lines.join('\n')).toMatch(/\[integrations\] integration [0-9a-f]{8} is not registered and its host is not started in this run: a code it provides is not defined \(QUOTE_0_1@/)
    expect(JSON.stringify([lines, noted])).not.toContain('site.example')
    expect(JSON.stringify([lines, noted])).not.toContain('bisq.eth')
    expect(MODULES.address.code).toContain('@bisq.eth')
  })
})

describe('a refused group whose revoke threw', () => {
  it('stays listed in the record and is not counted as a group the ledger lacks: the next start takes it away again', () => {
    const { made, run, noted } = refusedUse(false, { revokeThrows: true })
    run()
    expect(made.integrations.grants.get(PRINCIPAL)?.uses).toEqual([{ code: 'ETH_0_1', groups: ADDRESS_GROUPS }])
    expect(noted.filter((problem) => problem.code === 'listed-groups-not-held')).toEqual([])
  })
})
