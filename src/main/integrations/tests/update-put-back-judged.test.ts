// An update that fails puts back only what the rules allow as they stand then: a group of a use the rules refuse now, which the record the update undoes still lists, is not given
// back live, and the record the undo writes does not list it either, so the entry never shows on a group the ledger lacks.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Principal } from '../../../broker/policy/principal.js'
import { conformanceStandIn } from '../../dev/dev-integration-calls.js'
import { buildInstallPlan } from '../install-plan.js'
import { createInstallRunner } from '../install-runner.js'
import type { ItemAnswer } from '../install-prompt.js'
import { applyUpdate } from '../update-apply.js'
import type { ApplyDeps } from '../update-apply.js'
import { installedOf, planUpdate } from '../update-plan.js'
import type { UpdatePlan } from '../update-plan.js'
import { ORIGIN, createRig, standardDeclaration, tradeFile } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { MODULES } from './plan-support.js'
import { updatesRig } from './updates-rig.js'

const rigs: Rig[] = []
afterEach(() => {
  for (const made of rigs.splice(0)) made.dispose()
  setProblemNoter(() => undefined)
})

// The plan allows both uses: PAY_0_1@bisq.eth is no code the browser holds, so it reaches no keys beside IPFS_0_1. A standard that defines it makes it one that reaches payments,
// and the rules refuse a code that can send data out beside it: from then on the declaration as installed is refused its use of IPFS_0_1.
const before = [{ code: 'PAY_0_1@bisq.eth', why: 'To pay.' }, { code: 'IPFS_0_1', why: 'To keep.' }]
const file = tradeFile()
const files = { 'trade.json': file }
const principal = integrationPrincipal(ORIGIN, 'trade') ?? ''

async function setUp () {
  const made = createRig({ site: { integrations: [standardDeclaration(file, { uses: before })], files } })
  rigs.push(made)
  const deps = { ...made.deps, skipRunnableGate: true, invokeFor: conformanceStandIn(made.registry.view) }
  expect(await createInstallRunner(deps).install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
  expect(made.ledger.granted(principal).map((row) => `${row.code}.${row.group}`)).toContain('IPFS_0_1.read')
  // A standard installed while the person is asked about the update: the declaration the update replaces is refused now, the one it brings is not.
  expect(made.registry.install(MODULES.payments, { official: false, host: 'https://bisq.eth' }).ok).toBe(true)
  made.serve({ version: '1.0.1', integrations: [standardDeclaration(file, { uses: [{ code: 'IPFS_0_1', why: 'To keep.' }], name: 'Trade, renamed' })], files })
  const planned = await buildInstallPlan(deps, { hintedUrl: ORIGIN })
  if (!planned.ok) throw new Error(planned.refusal.words)
  const update = await planUpdate(deps, installedOf(made.integrations.entries(), ORIGIN), planned.plan)
  const hosts = { sleep: vi.fn(async (_principal: Principal) => {}), end: vi.fn(async (_principal: Principal) => {}) }
  return { made, update, deps: { ...deps, hosts, relaunch: vi.fn(async () => {}) } }
}

/** The ledger refuses the write of the update's answer after taking it, once: the undo that follows is the ledger's own again. */
const failingOnce = (use: ApplyDeps['use']): ApplyDeps['use'] => {
  let calls = 0
  return { ...use, grantPrincipal: (...args) => { use.grantPrincipal(...args); calls += 1; if (calls === 1) throw new Error('the disk refused') } }
}

const row = (made: Rig): { readonly state: string } | undefined => made.integrations.entries().find((entry) => entry.principal === principal)

const yes = (update: UpdatePlan): ReadonlyMap<string, ItemAnswer> => new Map(update.items.map((item) => [item.id, { id: item.id, grants: item.grants.map((grant) => ({ id: grant.id, risk: grant.risk, optional: grant.optional, on: true })), uses: [{ code: 'IPFS_0_1', groups: ['read'] }] }]))

describe('an update that fails and is undone, over a use the rules refuse by then', () => {
  it('does not give the group back, and the record it puts back does not list it', async () => {
    const { made, update, deps } = await setUp()
    expect(await applyUpdate({ ...deps, use: failingOnce(deps.use) }, update, yes(update), ORIGIN)).toMatchObject({ ok: false, refusal: { code: 'not-saved' } })
    expect(made.ledger.granted(principal).filter((row) => row.code === 'IPFS_0_1')).toEqual([])
    expect(made.integrations.grants.get(principal)?.uses.find((use) => use.code === 'IPFS_0_1')?.groups ?? []).toEqual([])
    expect(made.integrations.entries().find((entry) => entry.principal === principal)?.name).toBe('Trade')
  })

  it('says in the log which code it did not give back and how many groups of it, and nothing of whose they were', async () => {
    const { made, update, deps } = await setUp()
    const groups = made.integrations.grants.get(principal)?.uses.find((use) => use.code === 'IPFS_0_1')?.groups.length ?? 0
    expect(groups).toBeGreaterThan(0)
    const written: string[] = []
    const spy = vi.spyOn(console, 'warn').mockImplementation((line: unknown) => { written.push(String(line)) })
    try {
      await applyUpdate({ ...deps, use: failingOnce(deps.use) }, update, yes(update), ORIGIN)
    } finally {
      spy.mockRestore()
    }
    const told = written.filter((line) => line.includes('were not given back'))
    expect(told).toEqual([`[integrations] an update was undone and ${String(groups)} group(s) were not given back, because the rules refuse their code now: IPFS_0_1 (${String(groups)})`])
    expect(told[0]).not.toContain(ORIGIN)
    expect(told[0]).not.toContain(principal)
  })

  it('still gives back a group of a use the rules allow', async () => {
    const { made, update, deps } = await setUp()
    // The standard that made the rules refuse the use is gone again by the time the update is undone.
    made.registry.uninstall('PAY_0_1@bisq.eth', { official: false, host: 'https://bisq.eth' })
    const held = made.ledger.granted(principal).filter((row) => row.code === 'IPFS_0_1').map((row) => row.group)
    const record = made.integrations.grants.get(principal)
    expect(held).toContain('read')
    expect(await applyUpdate({ ...deps, use: failingOnce(deps.use) }, update, yes(update), ORIGIN)).toMatchObject({ ok: false, refusal: { code: 'not-saved' } })
    expect(made.ledger.granted(principal).filter((row) => row.code === 'IPFS_0_1').map((row) => row.group)).toEqual(held)
    expect(made.integrations.grants.get(principal)).toEqual(record)
  })
})

describe('an update that fails and whose rows cannot be put back', () => {
  it('says so in the words of the refusal, in the log and in the report, and still puts the records and the grants back', async () => {
    const { made, update, deps } = await setUp()
    const record = made.integrations.grants.get(principal)
    const real = made.integrations.change.bind(made.integrations)
    let changes = 0
    // The first change is the update's own; the one that puts the earlier rows back is refused.
    made.integrations.change = (edit) => { changes += 1; return changes === 1 ? real(edit) : { ok: false, reason: 'not-saved' } }
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return undefined })
    const written: string[] = []
    const spy = vi.spyOn(console, 'warn').mockImplementation((line: unknown) => { written.push(String(line)) })
    let result: Awaited<ReturnType<typeof applyUpdate>>
    try {
      result = await applyUpdate({ ...deps, use: failingOnce(deps.use) }, update, yes(update), ORIGIN)
    } finally {
      spy.mockRestore()
    }
    expect(result).toMatchObject({ ok: false, refusal: { code: 'not-saved' } })
    expect(result.ok ? '' : result.refusal.words).toContain('The earlier rows could not be put back')
    expect(result.ok ? '' : result.refusal.words).toContain('Remove them and add them again')
    expect(written.some((line) => line.includes('were not put back, so they still show the update that was undone: not-saved'))).toBe(true)
    expect(noted).toHaveLength(1)
    expect(noted[0]).toMatchObject({ area: 'integration', code: 'update-rows-not-put-back' })
    expect(made.integrations.grants.get(principal)?.uses.find((use) => use.code === 'IPFS_0_1')?.groups ?? []).toEqual([])
    expect(made.integrations.grants.get(principal)).toMatchObject({ declarationHash: record?.declarationHash })
  })

  it('stops the integration whose rows stayed, so no host starts from the update\'s declaration over the earlier files, and leaves the others as they were', async () => {
    const { made, update, deps } = await setUp()
    expect(row(made)?.state).not.toBe('off')
    const real = made.integrations.change.bind(made.integrations)
    let changes = 0
    made.integrations.change = (edit) => { changes += 1; return changes === 1 ? real(edit) : { ok: false, reason: 'not-saved' } }
    expect(await applyUpdate({ ...deps, use: failingOnce(deps.use) }, update, yes(update), ORIGIN)).toMatchObject({ ok: false, refusal: { code: 'not-saved' } })
    expect(made.integrations.grants.get(principal)?.stopped).toMatchObject({ reason: 'update-undone' })
    expect(made.integrations.grants.stopped().has(principal)).toBe(true)
    // The row the update wrote stays, and reads as off: nothing starts a host from it.
    expect(row(made)?.state).toBe('off')
  })

  it('does not stop the integration when the rows were put back', async () => {
    const { made, update, deps } = await setUp()
    expect(await applyUpdate({ ...deps, use: failingOnce(deps.use) }, update, yes(update), ORIGIN)).toMatchObject({ ok: false, refusal: { code: 'not-saved' } })
    expect(made.integrations.grants.get(principal)?.stopped).toBeUndefined()
    expect(row(made)?.state).not.toBe('off')
  })

  it('says nothing of the rows when they were put back', async () => {
    const { update, deps } = await setUp()
    const result = await applyUpdate({ ...deps, use: failingOnce(deps.use) }, update, yes(update), ORIGIN)
    expect(result.ok ? '' : result.refusal.words).not.toContain('could not be put back')
  })
})

/** The update is applied and fails at the ledger, and the change that puts the earlier rows back is refused: the rows keep the update's declaration, and the record goes back stopped. */
async function undoneWithRows () {
  const set = await setUp()
  const { made, update, deps } = set
  const earlier = made.integrations.entries()
  const real = made.integrations.change.bind(made.integrations)
  let changes = 0
  made.integrations.change = (edit) => { changes += 1; return changes === 1 ? real(edit) : { ok: false, reason: 'not-saved' } }
  expect(await applyUpdate({ ...deps, use: failingOnce(deps.use) }, update, yes(update), ORIGIN)).toMatchObject({ ok: false, refusal: { code: 'not-saved' } })
  made.integrations.change = real
  return { ...set, earlier, real }
}

const idOf = (made: Rig): string => made.integrations.entries().find((entry) => entry.principal === principal)?.id ?? ''

describe('the stop an undone update leaves, and who can lift it', () => {
  it('stays after Accept: it asks no question about a publisher, tells the person to add the integration again, and starts no host', async () => {
    const { made } = await undoneWithRows()
    const up = updatesRig(made)
    made.asked.length = 0
    made.script.press = 1
    expect(await up.updates.review(idOf(made))).toEqual({ outcome: 'kept-off' })
    expect(made.asked.map((question) => question.title)).toEqual(['Trade, renamed stays off'])
    expect(made.asked[0]?.message).toContain('Remove it and add it again')
    expect(made.integrations.grants.get(principal)?.stopped).toMatchObject({ reason: 'update-undone' })
    expect(made.integrations.grants.stopped().has(principal)).toBe(true)
    expect(row(made)?.state).toBe('off')
    expect(up.relaunch).not.toHaveBeenCalled()
  })

  it('is lifted with no publisher question once the rows and the record hold the same declaration again', async () => {
    const { made, earlier, real } = await undoneWithRows()
    expect(real(() => ({ ok: true, entries: earlier })).ok).toBe(true)
    const up = updatesRig(made)
    made.asked.length = 0
    expect(await up.updates.review(idOf(made))).toEqual({ outcome: 'accepted' })
    expect(made.asked).toEqual([])
    expect(made.integrations.grants.get(principal)?.stopped).toBeUndefined()
    expect(row(made)?.state).not.toBe('off')
    expect(up.relaunch).toHaveBeenCalledTimes(1)
  })
})

describe('an update that fails and whose records cannot be put back', () => {
  /** The write of the update's own records is made; the one that puts the earlier ones back is refused. */
  async function setUpRefusing () {
    const set = await setUp()
    const real = set.made.integrations.grants.putAll.bind(set.made.integrations.grants)
    let writes = 0
    set.made.integrations.grants.putAll = (grants) => { writes += 1; if (writes > 1) throw new Error('the disk refused'); real(grants) }
    return set
  }

  it('stops the integration in memory, tells the log and the report, and stays stopped when the person presses Accept over rows that went back', async () => {
    const { made, update, deps } = await setUpRefusing()
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return undefined })
    const written: string[] = []
    const spy = vi.spyOn(console, 'warn').mockImplementation((line: unknown) => { written.push(String(line)) })
    try {
      expect(await applyUpdate({ ...deps, use: failingOnce(deps.use) }, update, yes(update), ORIGIN)).toMatchObject({ ok: false, refusal: { code: 'not-saved' } })
    } finally {
      spy.mockRestore()
    }
    expect(made.integrations.grants.stopped().has(principal)).toBe(true)
    expect(made.integrations.grants.get(principal)?.stopped).toBeUndefined()
    expect(row(made)?.state).toBe('off')
    expect(written.some((line) => line.includes('were not put back, so their integrations are stopped'))).toBe(true)
    expect(noted).toHaveLength(1)
    expect(noted[0]).toMatchObject({ area: 'integration', code: 'update-records-not-put-back', detail: '1 record(s)' })
    // The rows went back to the earlier declaration while the record kept the update's: Accept does not run the one over the other.
    const up = updatesRig(made)
    made.asked.length = 0
    made.script.press = 1
    expect(await up.updates.review(idOf(made))).toEqual({ outcome: 'kept-off' })
    expect(made.asked.map((question) => question.title)).toEqual(['Trade stays off'])
    expect(made.integrations.grants.stopped().has(principal)).toBe(true)
    expect(up.relaunch).not.toHaveBeenCalled()
  })

  it('stops nothing when the update\'s own write was refused: the records never changed', async () => {
    const { made, update, deps } = await setUp()
    made.integrations.grants.putAll = () => { throw new Error('the disk refused') }
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      expect(await applyUpdate(deps, update, yes(update), ORIGIN)).toMatchObject({ ok: false, refusal: { code: 'not-saved' } })
    } finally {
      spy.mockRestore()
    }
    expect(made.integrations.grants.stopped().has(principal)).toBe(false)
    expect(row(made)?.state).not.toBe('off')
  })
})

describe('an update that fails and leaves both the rows and the records as it wrote them', () => {
  /** The update is applied and fails at the ledger; the write that puts the earlier records back and the change that puts the earlier rows back are both refused. */
  async function undoneWithNothingBack () {
    const set = await setUp()
    const { made, update, deps } = set
    const grants = made.integrations.grants
    const realPutAll = grants.putAll.bind(grants)
    let writes = 0
    grants.putAll = (records) => { writes += 1; if (writes > 1) throw new Error('the disk refused'); realPutAll(records) }
    const real = made.integrations.change.bind(made.integrations)
    let changes = 0
    made.integrations.change = (edit) => { changes += 1; return changes === 1 ? real(edit) : { ok: false, reason: 'not-saved' } }
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      expect(await applyUpdate({ ...deps, use: failingOnce(deps.use) }, update, yes(update), ORIGIN)).toMatchObject({ ok: false, refusal: { code: 'not-saved' } })
    } finally {
      spy.mockRestore()
    }
    made.integrations.change = real
    return set
  }

  it('stays stopped when the person presses Accept: the ledger, the standards and the kinds went back while the rows and the records hold the update, and no publisher is asked about', async () => {
    const { made } = await undoneWithNothingBack()
    expect(made.integrations.entries().find((entry) => entry.principal === principal)?.name).toBe('Trade, renamed')
    expect(made.integrations.grants.stopped().has(principal)).toBe(true)
    const up = updatesRig(made)
    made.asked.length = 0
    made.script.press = 1
    expect(await up.updates.review(idOf(made))).toEqual({ outcome: 'kept-off' })
    expect(made.asked.map((question) => question.title)).toEqual(['Trade, renamed stays off'])
    expect(made.asked[0]?.message).toContain('Remove it and add it again')
    expect(made.integrations.grants.stopped().has(principal)).toBe(true)
    expect(up.relaunch).not.toHaveBeenCalled()
  })

  it('stays stopped when another write of the record clears a stop held only in memory, and only removing the integration ends it', async () => {
    const { made } = await undoneWithNothingBack()
    const grants = made.integrations.grants
    const record = grants.get(principal)
    expect(record).toBeDefined()
    grants.put({ ...record!, grantedAt: record!.grantedAt + 1 })
    expect(grants.stopped().has(principal)).toBe(true)
    const up = updatesRig(made)
    made.script.press = 1
    expect(await up.updates.review(idOf(made))).toEqual({ outcome: 'kept-off' })
    expect(grants.delete(principal)).toBe(true)
    expect(grants.stopped().has(principal)).toBe(false)
  })
})

