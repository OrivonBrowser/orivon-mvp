// An update writes what the person answered under the rules as they stand when it writes: a standard that arrived while the question was open can make a
// rule refuse a use the plan allowed, and the update is refused in the refusal's words with every record, row and grant as it was.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Principal } from '../../../broker/policy/principal.js'
import { conformanceStandIn } from '../../dev/dev-integration-calls.js'
import { buildInstallPlan } from '../install-plan.js'
import { createInstallRunner } from '../install-runner.js'
import type { ItemAnswer } from '../install-prompt.js'
import { applyUpdate } from '../update-apply.js'
import { installedOf, planUpdate } from '../update-plan.js'
import type { UpdatePlan } from '../update-plan.js'
import { ORIGIN, createRig, standardDeclaration, tradeFile } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { MODULES } from './plan-support.js'

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

// The plan allows both uses: PAY_0_1@bisq.eth is no code the browser holds, so it reaches no keys beside IPFS_0_1. A standard that defines it, arriving while the
// question is open, makes it one that reaches payments, and the rules refuse a code that can send data out beside it.
const uses = [{ code: 'PAY_0_1@bisq.eth', why: 'To pay.' }, { code: 'IPFS_0_1', why: 'To keep.' }]
const file = tradeFile()
const files = { 'trade.json': file }
const principal = integrationPrincipal(ORIGIN, 'trade') ?? ''

async function setUp () {
  const made = createRig({ site: { integrations: [standardDeclaration(file, { uses })], files } })
  rigs.push(made)
  const deps = { ...made.deps, skipRunnableGate: true, invokeFor: conformanceStandIn(made.registry.view) }
  expect(await createInstallRunner(deps).install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
  made.serve({ version: '1.0.1', integrations: [standardDeclaration(file, { uses, name: 'Trade, renamed' })], files })
  const planned = await buildInstallPlan(deps, { hintedUrl: ORIGIN })
  if (!planned.ok) throw new Error(planned.refusal.words)
  const update = await planUpdate(deps, installedOf(made.integrations.entries(), ORIGIN), planned.plan)
  const hosts = { sleep: vi.fn(async (_principal: Principal) => {}), end: vi.fn(async (_principal: Principal) => {}) }
  return { made, update, deps: { ...deps, hosts, relaunch: vi.fn(async () => {}) } }
}

/** The answer of a person who presses Update on every row the question drew. */
const yes = (update: UpdatePlan): ReadonlyMap<string, ItemAnswer> => new Map(update.items.map((item) => [item.id, { id: item.id, grants: item.grants.map((grant) => ({ id: grant.id, risk: grant.risk, optional: grant.optional, on: true })), uses: [{ code: 'IPFS_0_1', groups: ['read'] }] }]))

describe('an update written under the rules as they stand then', () => {
  it('writes the answers when no standard arrived while the question was open', async () => {
    const { made, update, deps } = await setUp()
    expect(update.items.map((item) => item.kind)).not.toEqual(['same'])
    expect(await applyUpdate(deps, update, yes(update), ORIGIN)).toMatchObject({ ok: true })
    expect(made.integrations.entries().find((entry) => entry.principal === principal)?.name).toBe('Trade, renamed')
  })

  it('refuses the update in the refusal\'s words and leaves the rows, the record and the ledger as they were', async () => {
    const { made, update, deps } = await setUp()
    const record = made.integrations.grants.get(principal)
    const held = made.ledger.granted(principal)
    expect(made.registry.install(MODULES.payments, { official: false, host: 'https://bisq.eth' }).ok).toBe(true)
    const result = await applyUpdate(deps, update, yes(update), ORIGIN)
    expect(result).toMatchObject({ ok: false, refusal: { code: 'sends-out', words: expect.stringContaining('(PAY_0_1@bisq.eth)') } })
    expect(made.integrations.entries().find((entry) => entry.principal === principal)?.name).toBe('Trade')
    expect(made.integrations.grants.get(principal)).toEqual(record)
    expect(made.ledger.granted(principal)).toEqual(held)
  })

  it('judges a move nobody was asked about as well: the same refusal, with the rows, the record and the ledger as they were', async () => {
    const { made, update, deps } = await setUp()
    const record = made.integrations.grants.get(principal)
    const held = made.ledger.granted(principal)
    expect(made.registry.install(MODULES.payments, { official: false, host: 'https://bisq.eth' }).ok).toBe(true)
    // No answer for the integration: the update moved it quietly, and nothing the person said stands for what it is written with.
    const result = await applyUpdate(deps, update, new Map(), ORIGIN)
    expect(result).toMatchObject({ ok: false, refusal: { code: 'sends-out', words: expect.stringContaining('(PAY_0_1@bisq.eth)') } })
    expect(made.integrations.entries().find((entry) => entry.principal === principal)?.name).toBe('Trade')
    expect(made.integrations.grants.get(principal)).toEqual(record)
    expect(made.ledger.granted(principal)).toEqual(held)
  })

  it('writes a move nobody was asked about when the rules still allow it', async () => {
    const { made, update, deps } = await setUp()
    expect(await applyUpdate(deps, update, new Map(), ORIGIN)).toMatchObject({ ok: true })
    expect(made.integrations.entries().find((entry) => entry.principal === principal)?.name).toBe('Trade, renamed')
  })
})
