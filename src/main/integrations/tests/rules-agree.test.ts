// One rule, one judge, one attribution: a use a rule leaves off an integration is the same use whether an install, a start, an update or the undo of one judges it. A resolver whose key use is optional
// beside a data-out use it cannot do without is the case where two attributions differ: the rule is about the keys (`egress-keys`, `reach-checks.ts:73`), so the key use is the one taken, and the row,
// which the install accepted, is never turned off for the use it cannot do without. The rules are the real ones, over the real definitions of the wallet's Ethereum codes.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Integration } from '../../../contracts/index.js'
import { conformanceStandIn } from '../../dev/dev-integration-calls.js'
import { ruleOfThisVersion } from '../install-refusals.js'
import { plannedUses } from '../planned-uses.js'
import { recheckInstalledRules } from '../rules-at-start.js'
import { refusedCodesNow, refusedNow, takenNow } from '../rules-at-write.js'
import { ORIGIN, createRig, refusingNodes } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { resolverOf } from './name-call-world.js'
import { updatesRig } from './updates-rig.js'

const READ = 'ETH_NET_0_1_READONLY'
const KEYS = 'ETH_0_1'
const SEND = 'ETH_NET_0_1'
const ID = `${ORIGIN}#demo`
const PRINCIPAL = integrationPrincipal(ORIGIN, 'demo') ?? ''
const FILES = { 'resolver.html': '<!doctype html><title>resolver</title>' }
const KEYS_WORDS = 'A rule of this version refuses ETH_0_1 to a name resolution.'

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose(); vi.restoreAllMocks() })

const use = (code: string, optional: boolean): { code: string, optional?: true, why: string } => ({ code, ...(optional ? { optional: true as const } : {}), why: 'Needed.' })
const resolver = (...uses: ReadonlyArray<readonly [string, boolean]>): Integration => resolverOf(undefined, { entry: 'resolver.html', uses: uses.map(([code, optional]) => use(code, optional)) }) as Integration
/** The read it cannot do without, the key use it may do without and the data-out use it cannot do without. */
const KEYS_OPTIONAL = (): Integration => resolver([READ, false], [KEYS, true], [SEND, false])
const WITHOUT_KEYS = (): Integration => resolver([READ, false], [SEND, false])

function site (declaration: Integration): { readonly made: Rig, readonly up: ReturnType<typeof updatesRig> } {
  const made = createRig({ site: { integrations: [declaration], files: FILES } })
  rigs.push(made)
  return { made, up: updatesRig(made, { nodes: refusingNodes, invokeFor: conformanceStandIn(made.registry.view) }) }
}

const granted = (made: Rig, code: string): readonly string[] => made.registry.view.groupsFor(code).filter((group) => made.ledger.has(PRINCIPAL, code, group))
const rowOf = (made: Rig): { readonly state: string | undefined } => ({ state: made.integrations.entries().find((entry) => entry.id === ID)?.state })

/** What the person is left with: the record, what the broker holds of each use and whether the row is on. The same after an install, a start and an update. */
function stateOf (made: Rig): { readonly record: readonly string[], readonly keys: number, readonly send: boolean, readonly row: string | undefined } {
  return {
    record: made.integrations.grants.get(PRINCIPAL)?.uses.map((each) => each.code) ?? [],
    keys: granted(made, KEYS).length,
    send: granted(made, SEND).length > 0,
    row: rowOf(made).state
  }
}

/** A start's pass over the rules, and the refusals it tells. */
function start (made: Rig): ReturnType<typeof recheckInstalledRules>['refusals'] {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  return recheckInstalledRules({ integrations: made.integrations, standards: { view: made.registry.view }, use: made.use, refuseStarts: () => {} }).refusals
}

describe('a key use that is optional beside a data-out use that is required', () => {
  it('is the use every judge takes, and the use the data-out one is not: the plan, the write, a start and the put-back of an update', () => {
    const { made } = site(KEYS_OPTIONAL())
    const declaration = KEYS_OPTIONAL()
    const planned = plannedUses(declaration, { view: made.registry.view })
    expect(takenNow(declaration, planned, made.registry.view).map((each) => each.code)).toEqual([KEYS])
    expect([...refusedCodesNow(declaration, { view: made.registry.view })]).toEqual([KEYS])
    // The write refuses nothing when the plan left the key use off, and refuses with every refusal when it did not.
    expect(refusedNow(declaration, { view: made.registry.view }, [{ code: KEYS, words: KEYS_WORDS }])).toEqual([])
    expect(refusedNow(declaration, { view: made.registry.view }, []).length).toBeGreaterThan(0)
  })

  it('is left off by the install, which adds the row and tells the use in the words of the rule', async () => {
    const { made, up } = site(KEYS_OPTIONAL())
    expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed', ids: [ID] })
    expect(made.asked[0]?.facts).toEqual(expect.arrayContaining([KEYS_WORDS]))
    expect(made.asked[0]?.facts).not.toContain(ruleOfThisVersion('name-resolution', SEND))
    expect(stateOf(made)).toEqual({ record: [READ, SEND], keys: 0, send: true, row: stateOf(made).row })
    expect(stateOf(made).row).not.toBe('off')
  })

  it('is taken by a start in the same words, and a start never turns the row off or takes the data-out use', async () => {
    const { made, up } = site(KEYS_OPTIONAL())
    await up.runner.install({ hintedUrl: ORIGIN })
    const installed = stateOf(made)
    const told = start(made)
    expect(told.map((refusal) => [refusal.code, refusal.words, refusal.turnedOff])).toEqual([[KEYS, KEYS_WORDS, false]])
    expect(stateOf(made)).toEqual(installed)
  })

  it('is left off by an update that adds it, to the state the install leaves and in the same words, and a start after it changes nothing', async () => {
    const { made, up } = site(WITHOUT_KEYS())
    await up.runner.install({ hintedUrl: ORIGIN })
    expect(stateOf(made)).toMatchObject({ record: [READ, SEND], keys: 0, send: true })
    made.asked.length = 0
    made.serve({ version: '2.0.0', integrations: [KEYS_OPTIONAL()], files: FILES })
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
    expect(made.asked[0]?.facts).toEqual(expect.arrayContaining([KEYS_WORDS]))
    expect(made.asked[0]?.facts).not.toContain(ruleOfThisVersion('name-resolution', SEND))
    const updated = stateOf(made)
    expect(updated).toMatchObject({ record: [READ, SEND], keys: 0, send: true })
    expect(start(made).map((refusal) => [refusal.code, refusal.words, refusal.turnedOff])).toEqual([[KEYS, KEYS_WORDS, false]])
    expect(stateOf(made)).toEqual(updated)
  })

  it('is left off by an update that fails at the write as it was by the one that succeeds: the undo leaves the data-out use granted, and no key use', async () => {
    const { made, up } = site(WITHOUT_KEYS())
    await up.runner.install({ hintedUrl: ORIGIN })
    const before = stateOf(made)
    made.serve({ version: '2.0.0', integrations: [KEYS_OPTIONAL()], files: FILES })
    vi.spyOn(made.use, 'grantPrincipal').mockImplementationOnce(() => { throw new Error('ledger refused') })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'refused' })
    expect(stateOf(made)).toEqual(before)
    expect(made.integrations.grants.get(PRINCIPAL)?.version).toBe('1.0.0')
  })
})
