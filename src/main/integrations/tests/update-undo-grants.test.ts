// A failed update puts the broker back without forgetting the integration: a row the ledger still holds is not touched (the daily budget the person set, the figures the row carries, when it was given and what the
// person confirmed for it stay, and so do the day's counts), a group the stored record does not list is taken away even when the disk refuses, a group it lists that the update took away is given again, and a
// metered group that is gone from the ledger stays off, since the figure the person set went with its row and a group given back with none would read as no limit.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MeterLedger } from '../../../broker/grants/meter-ledger.js'
import type { CodeGrantLedgerOptions } from '../../../broker/grants/code-grant-ledger.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Integration } from '../../../contracts/index.js'
import { conformanceStandIn } from '../../dev/dev-integration-calls.js'
import { ORIGIN, createRig, refusingNodes } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { resolverOf } from './name-call-world.js'
import { memoryDisk } from './support.js'
import { updatesRig } from './updates-rig.js'
import type { UpdatesRig } from './updates-rig.js'

const READ = 'ETH_NET_0_1_READONLY'
const KEYS = 'ETH_0_1'
const SEND = 'ETH_NET_0_1'
const METERED = 'LLM_0_1'
const PRINCIPAL = integrationPrincipal(ORIGIN, 'demo') ?? ''
const FILES = { 'resolver.html': '<!doctype html><title>resolver</title>' }

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose(); vi.restoreAllMocks() })

const use = (code: string, optional: boolean): { code: string, optional?: true, why: string } => ({ code, ...(optional ? { optional: true as const } : {}), why: 'Needed.' })
const resolver = (...optional: readonly string[]): Integration => resolverOf(undefined, { entry: 'resolver.html', uses: [use(READ, false), ...optional.map((code) => use(code, true))] }) as Integration

/** The integration installed from `first`, over a ledger made with `codeGrants`, and the rig that updates it. */
async function installed (first: Integration, codeGrants?: Partial<CodeGrantLedgerOptions>): Promise<{ readonly made: Rig, readonly up: UpdatesRig }> {
  const made = createRig({ site: { integrations: [first], files: FILES }, ...(codeGrants === undefined ? {} : { codeGrants }) })
  rigs.push(made)
  const up = updatesRig(made, { nodes: refusingNodes, invokeFor: conformanceStandIn(made.registry.view) })
  expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
  return { made, up }
}

/** An update to `next` that asks, and fails when the first group is written to the broker, so its undo runs. Resolves to what the browser logged as a warning. */
async function failingUpdate (made: Rig, up: UpdatesRig, next: Integration): Promise<readonly string[]> {
  made.serve({ version: '2.0.0', integrations: [next], files: FILES })
  vi.spyOn(made.use, 'grantPrincipal').mockImplementationOnce(() => { throw new Error('ledger refused') })
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'refused' })
  return warned.mock.calls.map((call) => String(call[0]))
}

const groupsOf = (made: Rig, code: string): readonly string[] => made.registry.view.groupsFor(code)
const granted = (made: Rig, code: string): readonly string[] => groupsOf(made, code).filter((group) => made.ledger.has(PRINCIPAL, code, group))

describe('the undo of an update that failed', () => {
  it('leaves a row the ledger holds as it is: the daily budget the person set, the figures it carries, when it was given and what the person confirmed for it', async () => {
    let clock = 1000
    const { made, up } = await installed(resolver(KEYS), { now: () => clock })
    const group = granted(made, READ)[0] ?? ''
    expect(group).not.toBe('')
    made.ledger.grant(PRINCIPAL, READ, [group], { duration: 'remembered', askedAtInstall: true, budgets: { [group]: 4000 }, through: { [group]: { code: METERED, group: 'respond', dailyBudget: 900 } } })
    made.ledger.setGivenUnder(PRINCIPAL, READ, group, 'unchecked-https')
    const capped = made.ledger.get(PRINCIPAL, READ, group)
    expect(capped).toMatchObject({ grantedAt: 1000, givenUnder: 'unchecked-https', dailyBudget: 4000, throughBudgets: [{ code: METERED, group: 'respond', dailyBudget: 900 }] })
    clock = 9000

    await failingUpdate(made, up, resolver(KEYS, SEND))

    expect(made.ledger.get(PRINCIPAL, READ, group)).toEqual(capped)
  })

  it('keeps what the integration and each site through it used today', async () => {
    const meter = new MeterLedger({ now: () => 1000 })
    const { made, up } = await installed(resolver(KEYS), { onForget: (principal) => { meter.forget(principal) } })
    const group = granted(made, READ)[0] ?? ''
    meter.add(PRINCIPAL, READ, group, 120)
    meter.add(PRINCIPAL, READ, group, 30, 'https://reader.example')

    await failingUpdate(made, up, resolver(KEYS, SEND))

    expect(meter.used(PRINCIPAL, READ, group)).toBe(150)
    expect(meter.usedForRoot(PRINCIPAL, READ, group, 'https://reader.example')).toBe(30)
  })

  it('takes away a group the stored record does not list', async () => {
    const { made, up } = await installed(resolver(KEYS))
    const stray = groupsOf(made, SEND)[0] ?? ''
    expect(stray).not.toBe('')
    made.ledger.grant(PRINCIPAL, SEND, [stray], { duration: 'remembered', askedAtInstall: true })
    expect(made.integrations.grants.get(PRINCIPAL)?.uses.some((each) => each.code === SEND)).toBe(false)

    await failingUpdate(made, up, resolver(KEYS, SEND))

    expect(granted(made, SEND)).toEqual([])
    expect(granted(made, READ).length).toBeGreaterThan(0)
  })

  it('narrows every group it takes back when the disk refuses each write, and says which it could not save', async () => {
    const disk = memoryDisk()
    const { made, up } = await installed(resolver(KEYS), { storage: disk.storage })
    const strays = groupsOf(made, SEND)
    expect(strays.length).toBeGreaterThan(1)
    made.ledger.grant(PRINCIPAL, SEND, strays, { duration: 'remembered', askedAtInstall: true })
    disk.refusing.on = true

    const warned = await failingUpdate(made, up, resolver(KEYS, SEND))

    expect(granted(made, SEND)).toEqual([])
    expect(granted(made, READ).length).toBeGreaterThan(0)
    for (const group of strays) expect(warned.some((line) => line.includes(group) && line.includes(SEND) && line.includes(PRINCIPAL))).toBe(true)
  })

  it('gives again a group the stored record lists and the update took away', async () => {
    // A resolver holds the broadcast alone and is refused the keys alone, so what the update takes away is the broadcast: the keys it adds are what a rule refuses it beside.
    const { made, up } = await installed(resolver(SEND))
    const before = granted(made, SEND)
    expect(before.length).toBeGreaterThan(0)

    await failingUpdate(made, up, resolver(SEND, KEYS))

    expect(made.integrations.grants.get(PRINCIPAL)?.version).toBe('1.0.0')
    expect(granted(made, SEND)).toEqual(before)
  })

  it('gives a metered group the update took from the ledger back with the daily limit its row held, never with none', async () => {
    const { made, up } = await installed(resolver(METERED))
    expect(made.use.budgets.change(PRINCIPAL, METERED, 'respond', 100)).toBe(true)
    made.serve({ version: '2.0.0', integrations: [resolver(METERED, KEYS, SEND)], files: FILES })
    // The update's write takes the row (as the forgetting of a principal whose type changed does) and then fails: the undo finds the record listing a group the ledger lacks, and the limit read before the update.
    vi.spyOn(made.use, 'grantPrincipal').mockImplementationOnce((principal) => { made.use.revokePrincipal(principal, METERED, 'respond'); throw new Error('ledger refused') })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'refused' })

    expect(made.ledger.has(PRINCIPAL, METERED, 'respond')).toBe(true)
    expect(made.use.budgets.holdings(PRINCIPAL).find((held) => held.code === METERED && held.group === 'respond')?.budget).toBe(100)
    expect(made.integrations.grants.get(PRINCIPAL)?.uses.find((each) => each.code === METERED)?.groups).toEqual(['respond'])
  })

  it('leaves off a metered group the ledger no longer holds, whatever the record lists, and says which', async () => {
    const { made, up } = await installed(resolver(METERED))
    // The row went with the figure the person had set on it, and the record still lists the group.
    expect(made.integrations.grants.get(PRINCIPAL)?.uses.find((each) => each.code === METERED)?.groups).toEqual(['respond'])
    expect(made.ledger.revoke(PRINCIPAL, METERED, 'respond')).toBe(true)

    const warned = await failingUpdate(made, up, resolver(METERED, KEYS, SEND))

    expect(made.ledger.has(PRINCIPAL, METERED, 'respond')).toBe(false)
    expect(warned.some((line) => line.includes(PRINCIPAL) && line.includes(METERED) && line.includes('respond') && /left off|stays off/i.test(line))).toBe(true)
    expect(granted(made, READ).length).toBeGreaterThan(0)
  })
})
