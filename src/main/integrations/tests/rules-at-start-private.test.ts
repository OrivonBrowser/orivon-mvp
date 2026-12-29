// A private window holds an installed integration the person allowed there to the rules a start holds it to, and writes nothing: the stores of a private session keep a change in memory,
// so a grant a rule refuses is not live in it, a provider of a code with no definition is not started in it, and the profile's files stay as they were.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Integration } from '../../../contracts/index.js'
import { setPrivateWindows } from '../../../integrations/registry-edit.js'
import { createRemovalHold, heldCondition } from '../../integration-host/removal-hold.js'
import { listIntegrations } from '../../newtab/integration-list-provider.js'
import { createIntegrationsService } from '../integrations-service.js'
import { recheckInstalledRules } from '../rules-at-start.js'
import { withUses } from './plan-support.js'
import { createRig } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { ORIGIN, grantFor, installed, nodeDeclaration } from './support.js'

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

const ADDRESS_GROUPS = ['addresses', 'sign', 'series', 'plan']
const PRINCIPAL = integrationPrincipal(ORIGIN, 'price') ?? ''

const filesOf = (dir: string): Record<string, string> =>
  Object.fromEntries(readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => [join(entry.parentPath, entry.name), readFileSync(join(entry.parentPath, entry.name), 'utf8')]))

/** The profile of a person who installed `declaration`, accepted `uses` for it and allowed it in private windows, and a private session opened over a copy of what that profile holds. */
function privateWindow (declaration: Integration, key: string, uses: ReadonlyArray<{ readonly code: string, readonly groups: readonly string[] }>) {
  const profile = createRig()
  rigs.push(profile)
  expect(profile.integrations.install(installed(declaration, key)).ok).toBe(true)
  const id = profile.integrations.entries().find((entry) => entry.principal === PRINCIPAL)?.id ?? ''
  expect(profile.integrations.change((entries) => setPrivateWindows(entries, id, true)).ok).toBe(true)
  profile.integrations.grants.put(grantFor(declaration, ORIGIN, { uses }))
  const before = JSON.stringify(filesOf(profile.userData))
  const made = createRig({ privateSession: true, userData: profile.userData })
  rigs.push(made)
  for (const { code, groups } of uses) made.ledger.grant(PRINCIPAL, code, groups, { duration: 'remembered', askedAtInstall: true })
  const refused: string[] = []
  const logged: string[] = []
  const hold = createRemovalHold()
  const run = (): ReturnType<typeof recheckInstalledRules> =>
    recheckInstalledRules({ integrations: made.integrations, standards: { view: made.registry.view }, use: made.use, refuseStarts: (principal, why) => { refused.push(principal); hold.refuse(principal, why) }, log: (message) => logged.push(message) })
  return { profile, made, before, refused, logged, hold, run }
}

describe('a private window holds an installed integration to the rules of this version', () => {
  const declaration = { ...withUses(nodeDeclaration('price', ['ETH_PRICE_0_1']), 'ETH_0_1'), capabilities: {} }

  it('has a grant a rule refuses taken from the broker, and the row turned off, in the window', () => {
    const { made, refused, logged, run } = privateWindow(declaration, 'ETH_PRICE_0_1', [{ code: 'ETH_0_1', groups: ADDRESS_GROUPS }])
    expect(made.integrations.entries().find((entry) => entry.principal === PRINCIPAL)?.state).toBe('on')
    expect(ADDRESS_GROUPS.every((group) => made.ledger.has(PRINCIPAL, 'ETH_0_1', group))).toBe(true)
    const { refusals } = run()
    expect(refusals).toHaveLength(1)
    expect(refusals[0]).toMatchObject({ principal: PRINCIPAL, code: 'ETH_0_1', turnedOff: true })
    expect(ADDRESS_GROUPS.some((group) => made.ledger.has(PRINCIPAL, 'ETH_0_1', group))).toBe(false)
    expect(made.integrations.entries().find((entry) => entry.principal === PRINCIPAL)?.state).toBe('off')
    // Nothing of it starts in the window, whatever the row says, and the log says so.
    expect(refused).toEqual([PRINCIPAL])
    expect(logged.join('\n')).toMatch(/\[integrations\] integration [0-9a-f]{8} is not started in this private window/)
    expect(logged.join('\n')).not.toContain('site.example')
  })

  it('lists the integration it does not start to a dashboard in words that do not name the window\'s mode', () => {
    const { made, hold, run } = privateWindow(declaration, 'ETH_PRICE_0_1', [{ code: 'ETH_0_1', groups: ADDRESS_GROUPS }])
    run()
    const condition = heldCondition(hold, () => undefined)
    const listed = listIntegrations({ entries: () => made.integrations.entries(), healthOf: (row) => (row.principal === undefined ? undefined : condition(row.principal)) ?? { status: 'working' } })
    const held = listed.filter((each) => each.health === 'needs-setup')
    expect(held).toHaveLength(1)
    expect(held[0]?.healthReason).toMatch(/^Stopped for this run: a rule of this version refused a use it held, and the browser took that use away for this run but could not save that/)
    expect(held[0]?.healthReason).not.toMatch(/private|window|incognito/i)
  })

  it('starts an integration whose refused use is optional without that use, as a normal window does, and its row does not say a use was held', () => {
    const optional = { ...withUses(nodeDeclaration('price', ['ETH_PRICE_0_1']), { code: 'ETH_0_1', optional: true }), capabilities: {} }
    const { made, refused, logged, hold, run } = privateWindow(optional, 'ETH_PRICE_0_1', [{ code: 'ETH_0_1', groups: ADDRESS_GROUPS }])
    const { refusals, notRegistered } = run()
    expect(refusals[0]).toMatchObject({ principal: PRINCIPAL, code: 'ETH_0_1', turnedOff: false })
    expect(ADDRESS_GROUPS.some((group) => made.ledger.has(PRINCIPAL, 'ETH_0_1', group))).toBe(false)
    expect(made.integrations.entries().find((entry) => entry.principal === PRINCIPAL)?.state).toBe('on')
    expect(refused).toEqual([])
    expect([...notRegistered]).toEqual([])
    expect(heldCondition(hold, () => undefined)(PRINCIPAL)).toBeUndefined()
    expect(logged.join('\n')).not.toContain('is not started')
  })

  it('writes nothing of it to the profile: its files, and the grants a normal session reads from them, are as they were', () => {
    const { profile, made, before, run } = privateWindow(declaration, 'ETH_PRICE_0_1', [{ code: 'ETH_0_1', groups: ADDRESS_GROUPS }])
    run()
    expect(made.integrations.grants.get(PRINCIPAL)?.uses).toEqual([{ code: 'ETH_0_1', groups: [] }])
    expect(JSON.stringify(filesOf(profile.userData))).toBe(before)
    const normal = createIntegrationsService({ userData: profile.userData, privateSession: false, log: () => {} })
    expect(normal.grants.get(PRINCIPAL)?.uses).toEqual([{ code: 'ETH_0_1', groups: ADDRESS_GROUPS }])
    expect(normal.entries().find((entry) => entry.principal === PRINCIPAL)?.state).toBe('on')
  })

  it('leaves a provider of a code with no definition unregistered and refuses its starts, and keeps what it holds as it was', () => {
    const provider = { ...withUses(nodeDeclaration('price', ['QUOTE_0_1@bisq.eth']), 'ETH_0_1'), capabilities: {} }
    const { made, before, profile, refused, run } = privateWindow(provider, 'QUOTE_0_1@bisq.eth', [{ code: 'ETH_0_1', groups: ADDRESS_GROUPS }])
    const { notRegistered } = run()
    expect([...notRegistered]).toEqual([PRINCIPAL])
    expect(refused).toEqual([PRINCIPAL])
    expect(ADDRESS_GROUPS.every((group) => made.ledger.has(PRINCIPAL, 'ETH_0_1', group))).toBe(true)
    expect(JSON.stringify(filesOf(profile.userData))).toBe(before)
  })
})
