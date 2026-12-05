// A standard installed or removed while Orivon runs changes what the rules read: the groups they refuse leave the ledger at once, the integration's record and rows are judged again once the change
// has settled, the principals the start left unstarted stay as they were, and no principal is newly refused a start.
import { afterEach, describe, expect, it } from 'vitest'
import { createUseCapability } from '../../../broker/capabilities/use.js'
import { NO_DAILY_LIMIT, budgetOfGrant } from '../../../broker/grants/code-grant-storage.js'
import type { DailyBudget } from '../../../broker/grants/code-grant-storage.js'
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
function world (provides: readonly string[] = ['ETH_PRICE_0_1'], reading: { failing?: boolean, unreadable?: string, budgetUnreadable?: boolean, privateSession?: boolean } = {}) {
  const made = createRig()
  rigs.push(made)
  const declaration = { ...withUses(nodeDeclaration('price', provides), { code: LIST, optional: true }), capabilities: {} }
  expect(made.integrations.install(installed(declaration, provides[0] as string)).ok).toBe(true)
  made.integrations.grants.put(grantFor(declaration, ORIGIN, { uses: [{ code: LIST, groups: ['main'] }] }))
  made.ledger.grant(PRINCIPAL, LIST, ['main'], { duration: 'remembered', askedAtInstall: true })
  const live = createLiveRegistry()
  const refused: string[] = []
  const reasons: string[] = []
  const ended: string[] = []
  const notRegistered = new Set<string>()
  const waiting: Array<() => void> = []
  const logged: string[] = []
  // The declaration of the principal named in `unreadable` cannot be read, which only its own judgment finds out.
  const rows = (): ReturnType<typeof made.integrations.entries> => made.integrations.entries().map((row) => row.principal === reading.unreadable ? { ...row, declaration: { ...row.declaration, get codes (): never { throw new Error('the declaration could not be read') } } as never } : row)
  const integrations = { entries: () => { if (reading.failing === true) throw new Error('the registry could not be read'); return rows() }, grants: made.integrations.grants, change: made.integrations.change, privateSession: reading.privateSession === true }
  // The broker cannot say what budget a row holds, so no row it takes can be put back as it was.
  const use = reading.budgetUnreadable === true ? { ...made.use, grantedPrincipal: (): never => { throw new Error('the grants could not be read') } } : made.use
  recheckWhenStandardsChange({ integrations, standards: { view: live.view }, use, refuseStarts: (principal, why) => { refused.push(principal); reasons.push(why) }, endHost: (principal) => { ended.push(principal) }, notRegistered, onChange: live.onChange, later: (run) => waiting.push(run), log: (message) => logged.push(message) })
  const settle = (): void => { for (const run of waiting.splice(0)) run() }
  /** The broker's check of a call, over the registry the standards are installed in and the ledger the integration's grants are in. */
  const calling = createUseCapability({ ledger: made.ledger, standards: live.view, now: () => 1000, canonical: (origin) => origin })
  return { made, live, refused, reasons, ended, notRegistered, settle, logged, calling }
}

describe('a standard installed while Orivon runs', () => {
  it('has the grants held on its code taken from the ledger at once, and its record judged once the change settles, once for a burst of changes', () => {
    const { made, live, settle } = world()
    expect(made.ledger.has(PRINCIPAL, LIST, 'main')).toBe(true)
    expect(live.install(MODULES.address, BISQ).ok).toBe(true)
    expect(live.install(MODULES.read, BISQ).ok).toBe(true)
    // The ledger is read at every step, so no call is allowed a grant the rules refuse; the record, the rows and the report wait for the change to settle, so a standard replaced in two steps is not read between them.
    expect(made.ledger.has(PRINCIPAL, LIST, 'main')).toBe(false)
    expect(made.integrations.grants.get(PRINCIPAL)?.uses).toEqual([{ code: LIST, groups: ['main'] }])
    settle()
    expect(made.ledger.has(PRINCIPAL, LIST, 'main')).toBe(false)
    expect(made.integrations.grants.get(PRINCIPAL)?.uses).toEqual([{ code: LIST, groups: [] }])
  })

  it('has no grant of a code that just got its definition live to a call made before the deferred pass, when the rules refuse the use', () => {
    const { made, live, settle, calling } = world()
    // Before the code had a definition, the grant of it could not be judged; it is a grant of an Address list, which the rules refuse a network node.
    expect(live.install(MODULES.address, BISQ).ok).toBe(true)
    // The pass waits for `later`, so this call comes first, as one from the running integration does.
    expect(() => { calling.authorizePrincipal(PRINCIPAL, LIST, 'act', []).release() }).toThrow(/not granted/)
    expect(made.integrations.grants.get(PRINCIPAL)?.uses).toEqual([{ code: LIST, groups: ['main'] }])
    settle()
    expect(made.integrations.grants.get(PRINCIPAL)?.uses).toEqual([{ code: LIST, groups: [] }])
    expect(() => { calling.authorizePrincipal(PRINCIPAL, LIST, 'act', []).release() }).toThrow(/not granted/)
  })

  it('reports a group it took at once when the change settles, and does not take it from the ledger twice', () => {
    const { made, live, settle } = world()
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return undefined })
    expect(live.install(MODULES.address, BISQ).ok).toBe(true)
    expect(noted).toEqual([])
    settle()
    expect(noted).toHaveLength(1)
    expect(noted[0]).toMatchObject({ area: 'integration', code: 'rule-recheck' })
    expect(noted[0]?.detail).toContain('taken from the broker main')
    expect(made.ledger.has(PRINCIPAL, LIST, 'main')).toBe(false)
  })

  it('says the refused code without its host in the report of a private session, and with it in any other', () => {
    for (const privateSession of [true, false]) {
      const { live, settle } = world(['ETH_PRICE_0_1'], { privateSession })
      const noted: NewProblem[] = []
      setProblemNoter((problem) => { noted.push(problem); return undefined })
      expect(live.install(MODULES.address, BISQ).ok).toBe(true)
      settle()
      const detail = noted.find((problem) => problem.code === 'rule-recheck')?.detail ?? ''
      expect(detail).toContain(`refuses ${privateSession ? 'LIST_0_1@' : LIST}`)
      expect(detail.includes('bisq.eth')).toBe(!privateSession)
    }
  })

  it('holds the integration whose judgment throws and judges the others, so none keeps a grant the rules refuse because of another', () => {
    const { made, live, refused, reasons, ended, settle, logged } = world(['ETH_PRICE_0_1'], { unreadable: PRINCIPAL })
    const other = { ...withUses(nodeDeclaration('other', ['ETH_PRICE_0_1']), { code: LIST, optional: true }), capabilities: {} }
    const OTHER = integrationPrincipal(ORIGIN, 'other') ?? ''
    expect(made.integrations.install(installed(other, 'ETH_PRICE_0_1')).ok).toBe(true)
    made.integrations.grants.put(grantFor(other, ORIGIN, { uses: [{ code: LIST, groups: ['main'] }] }))
    made.ledger.grant(OTHER, LIST, ['main'], { duration: 'remembered', askedAtInstall: true })
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return undefined })
    expect(live.install(MODULES.address, BISQ).ok).toBe(true)
    expect(() => { settle() }).not.toThrow()
    // The one that threw is held for the run, with the words its row and its report say, and the report names it and why.
    expect(refused).toEqual([PRINCIPAL])
    expect(reasons[0]).toMatch(/^Stopped for this run: .*could not be checked/)
    // Nothing keeps running on a grant that could not be judged.
    expect(ended).toEqual([PRINCIPAL])
    const failed = noted.filter((problem) => problem.code === 'rule-recheck-failed')
    expect(failed).toHaveLength(1)
    // It ran, so the report says it is stopped and not that it was not started.
    expect(failed[0]?.summary).toContain('is stopped for this run')
    expect(failed[0]?.detail).toContain(PRINCIPAL)
    expect(failed[0]?.detail).toContain('the declaration could not be read')
    expect(logged.join('\n')).toContain('is held back for the run')
    // The other is judged: its grant is taken, its record and its report follow the change.
    expect(made.ledger.has(OTHER, LIST, 'main')).toBe(false)
    expect(made.integrations.grants.get(OTHER)?.uses).toEqual([{ code: LIST, groups: [] }])
    expect(noted.some((problem) => problem.code === 'rule-recheck' && problem.detail?.includes(OTHER))).toBe(true)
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

  it('gives back a group it took at once that the settled verdict no longer refuses, and says so, so a restart keeps no split between the ledger and the record', () => {
    const { made, live, settle, logged } = world()
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return undefined })
    expect(live.install(MODULES.address, BISQ).ok).toBe(true)
    expect(made.ledger.has(PRINCIPAL, LIST, 'main')).toBe(false)
    // The definition goes before the change settles: a use of a code nothing defines is not judged, so what the change passed through took nothing for good.
    expect(live.uninstall(LIST, BISQ)).toBe(true)
    settle()
    expect(made.ledger.has(PRINCIPAL, LIST, 'main')).toBe(true)
    expect(made.integrations.grants.get(PRINCIPAL)?.uses).toEqual([{ code: LIST, groups: ['main'] }])
    expect(logged.join('\n')).toContain(`the group main of ${LIST} was given back to ${PRINCIPAL}`)
    expect(noted.filter((problem) => problem.code === 'rule-recheck')).toEqual([])
  })

  it('takes a group of the code granted between the two passes from the ledger again, whatever the first pass took', () => {
    const { made, live, settle } = world()
    expect(live.install(MODULES.address, BISQ).ok).toBe(true)
    expect(made.ledger.has(PRINCIPAL, LIST, 'main')).toBe(false)
    made.ledger.grant(PRINCIPAL, LIST, ['main'], { duration: 'remembered', askedAtInstall: true })
    settle()
    expect(made.ledger.has(PRINCIPAL, LIST, 'main')).toBe(false)
    expect(made.integrations.grants.get(PRINCIPAL)?.uses).toEqual([{ code: LIST, groups: [] }])
  })

  it('takes at once the group of a provider of a code with no definition when another code it provides answers others', () => {
    const { made, live, settle } = world(['ETH_PRICE_0_1', 'QUOTE_0_1@bisq.eth'])
    expect(live.install(MODULES.read, BISQ).ok).toBe(true)
    settle()
    expect(live.uninstall('QUOTE_0_1@bisq.eth', BISQ)).toBe(true)
    settle()
    expect(made.ledger.has(PRINCIPAL, LIST, 'main')).toBe(true)
    // It provides a code nothing defines and another that others may call: the pass at once judges it without the first, and the second is enough to refuse the address list.
    expect(live.install(MODULES.address, BISQ).ok).toBe(true)
    expect(made.ledger.has(PRINCIPAL, LIST, 'main')).toBe(false)
    settle()
    expect(made.integrations.grants.get(PRINCIPAL)?.uses).toEqual([{ code: LIST, groups: [] }])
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
    // It provides a code nothing defines, so it is left to the pass the change settles to, which is the one that judges it as one that answers others.
    expect(made.ledger.has(PRINCIPAL, LIST, 'main')).toBe(true)
    settle()
    expect(made.ledger.has(PRINCIPAL, LIST, 'main')).toBe(false)
    expect(made.integrations.grants.get(PRINCIPAL)?.uses).toEqual([{ code: LIST, groups: [] }])
  })
  describe('gives back a group it took at once with the daily limit the person set on it', () => {
    /** The budget the day's calls are counted against: the figure the row holds, else the default of an integration, which is no limit. */
    const budgetOf = (made: ReturnType<typeof world>['made']): unknown => { const row = made.ledger.get(PRINCIPAL, LIST, 'main'); return row === undefined ? undefined : budgetOfGrant(row) }

    it.each<[DailyBudget, DailyBudget]>([[100, 100], [NO_DAILY_LIMIT, NO_DAILY_LIMIT]])('a limit of %j the person set comes back as %j, so it does not read as looser', (chosen, expected) => {
      const { made, live, settle } = world()
      expect(made.ledger.setDailyBudget(PRINCIPAL, LIST, 'main', chosen)).toBe(true)
      expect(live.install(MODULES.address, BISQ).ok).toBe(true)
      expect(made.ledger.has(PRINCIPAL, LIST, 'main')).toBe(false)
      expect(live.uninstall(LIST, BISQ)).toBe(true)
      settle()
      expect(budgetOf(made)).toBe(expected)
      expect(made.ledger.get(PRINCIPAL, LIST, 'main')?.dailyBudget).toBe(chosen)
    })

    it('a group that held no figure comes back holding none, so it reads as the default of an integration and no figure is written', () => {
      const { made, live, settle } = world()
      expect(made.ledger.get(PRINCIPAL, LIST, 'main')?.dailyBudget).toBeUndefined()
      expect(live.install(MODULES.address, BISQ).ok).toBe(true)
      expect(live.uninstall(LIST, BISQ)).toBe(true)
      settle()
      expect(made.ledger.has(PRINCIPAL, LIST, 'main')).toBe(true)
      expect(made.ledger.get(PRINCIPAL, LIST, 'main')?.dailyBudget).toBeUndefined()
      expect(budgetOf(made)).toBe(NO_DAILY_LIMIT)
    })

    it('does not give back a group whose budget could not be read, and says so in the log and the report, so it never comes back looser', () => {
      const { made, live, settle, logged } = world(['ETH_PRICE_0_1'], { budgetUnreadable: true })
      const noted: NewProblem[] = []
      setProblemNoter((problem) => { noted.push(problem); return undefined })
      expect(made.ledger.setDailyBudget(PRINCIPAL, LIST, 'main', 100)).toBe(true)
      expect(live.install(MODULES.address, BISQ).ok).toBe(true)
      expect(made.ledger.has(PRINCIPAL, LIST, 'main')).toBe(false)
      expect(live.uninstall(LIST, BISQ)).toBe(true)
      settle()
      expect(made.ledger.has(PRINCIPAL, LIST, 'main')).toBe(false)
      expect(logged.join('\n')).toContain(`the group main of ${LIST} was not given back to ${PRINCIPAL}`)
      const left = noted.filter((problem) => problem.code === 'give-back-budget-unknown')
      expect(left).toHaveLength(1)
      expect(left[0]?.detail).toContain(PRINCIPAL)
      expect(left[0]?.detail).toContain(LIST)
    })

    it('says the code of a group it did not give back without its host in the report of a private session, and with it in any other', () => {
      for (const privateSession of [true, false]) {
        const { made, live, settle } = world(['ETH_PRICE_0_1'], { budgetUnreadable: true, privateSession })
        const noted: NewProblem[] = []
        setProblemNoter((problem) => { noted.push(problem); return undefined })
        expect(live.install(MODULES.address, BISQ).ok).toBe(true)
        expect(made.ledger.has(PRINCIPAL, LIST, 'main')).toBe(false)
        expect(live.uninstall(LIST, BISQ)).toBe(true)
        settle()
        const detail = noted.find((problem) => problem.code === 'give-back-budget-unknown')?.detail ?? ''
        expect(detail).toContain('LIST_0_1')
        expect(detail.includes('bisq.eth')).toBe(!privateSession)
      }
    })

    it('does not list a group it did not give back in the record either, so the entry never shows on a group the ledger lacks', () => {
      const { made, live, settle } = world(['ETH_PRICE_0_1'], { budgetUnreadable: true })
      setProblemNoter(() => undefined)
      expect(made.ledger.setDailyBudget(PRINCIPAL, LIST, 'main', 100)).toBe(true)
      expect(live.install(MODULES.address, BISQ).ok).toBe(true)
      expect(live.uninstall(LIST, BISQ)).toBe(true)
      expect(made.integrations.grants.get(PRINCIPAL)?.uses).toEqual([{ code: LIST, groups: ['main'] }])
      settle()
      expect(made.ledger.has(PRINCIPAL, LIST, 'main')).toBe(false)
      // The code stays in the record with no group, as the entry reads a code the person switched off.
      expect(made.integrations.grants.get(PRINCIPAL)?.uses).toEqual([{ code: LIST, groups: [] }])
    })

    it('keeps the figure of a grant given again between the passes, when the settled verdict no longer refuses the group', () => {
      const { made, live, settle } = world()
      expect(made.ledger.setDailyBudget(PRINCIPAL, LIST, 'main', 100)).toBe(true)
      expect(live.install(MODULES.address, BISQ).ok).toBe(true)
      expect(live.uninstall(LIST, BISQ)).toBe(true)
      // The person set a tighter figure when they gave the group again, before the change settled.
      made.ledger.grant(PRINCIPAL, LIST, ['main'], { duration: 'remembered', askedAtInstall: true, budgets: { main: 10 } })
      settle()
      expect(budgetOf(made)).toBe(10)
    })
  })
})
