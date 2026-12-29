// The way from the node's page to the bug report, through the door the package registers: what the page tells (`../../integration/chain-report.ts`) is taken by the host report taker of the node's own principal and
// stated under `packages.swarm`. The section's own rules, over a section built by hand, are `report-section.test.ts`; the refusals the counts come from are the units of the gate (`../../integration/tests/`).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import { originOf } from '../../../../main/integrations/install-entry-points.js'
import { SWARM_NODE_ID } from '../../integration/declaration.js'
import type { BroadcastCounts } from '../../integration/node-broadcast-gate.js'
import { SWARM_PACKET } from '../../listing.js'
import { SWARM_NODE_IDENTITY } from '../../node-protocol/protocol.js'
import type { SwarmPackageDeps } from '../index.js'

vi.mock('electron', async () => ({ safeStorage: (await import('../../../../main/passwords/dev-password-storage.js')).createFakeKeyring() }))
vi.mock('../../../../main/diagnostics/problem-hook.js', () => ({ noteProblem: () => undefined }))

const PRINCIPAL = integrationPrincipal(originOf(SWARM_PACKET), SWARM_NODE_ID)
const NO_REFUSALS = { malformed: 0, 'unsupported-type': 0, 'no-purchase': 0, 'wrong-chain': 0, 'wrong-sender': 0, value: 0, 'other-contract': 0, 'other-call': 0, 'over-fee': 0 } satisfies BroadcastCounts['refused']
/** The seven transactions a node's wallet signs and the gate refuses, by the reason each was: three purchases of storage, two calls that are none, one to another contract and one another key signed. */
const SEVEN_REFUSED: BroadcastCounts = { allowed: 0, refused: { ...NO_REFUSALS, 'no-purchase': 3, 'other-call': 2, 'other-contract': 1, 'wrong-sender': 1 } }
const ADDRESS = '0x52908400098527886e0f7030069857d2e4169ee7'

type Report = Readonly<Record<string, string | number | boolean>>

interface Registered {
  /** The taker the browser lends the node's page for its reports. */
  readonly take: ((report: Report) => void) | undefined
  /** The section as the bug report reads it. */
  readonly section: () => Record<string, unknown> | undefined
  readonly chain: typeof import('../../integration/chain-report.js')
  readonly hooks: typeof import('../../../../main/integration-host/host-offer-hook.js')
  readonly sections: typeof import('../../../../main/diagnostics/package-sections.js')
}

/** The package registered afresh, so no count of an earlier test is in its section; `folder` is the profile's folder, where an earlier version's node left what it kept. */
async function registered (folder?: string): Promise<Registered> {
  vi.resetModules()
  const sections = await import('../../../../main/diagnostics/package-sections.js')
  const hooks = await import('../../../../main/integration-host/host-offer-hook.js')
  const chain = await import('../../integration/chain-report.js')
  const { registerSwarmPackage } = await import('../index.js')
  const integrations: SwarmPackageDeps['integrations'] = { entries: () => [], change: () => ({ ok: true, entries: [] }) as never, onChange: () => () => {}, revocationOf: () => undefined }
  registerSwarmPackage({ isPrivate: false, folder, broker: () => undefined, integrations })
  cleanup = () => { sections.clearReportSections(); hooks.clearHostOffers() }
  return { take: PRINCIPAL === null ? undefined : hooks.hostReportOf(PRINCIPAL), section: () => sections.packageSections()[SWARM_PACKET.name] as Record<string, unknown> | undefined, chain, hooks, sections }
}

let cleanup: () => void = () => {}
beforeEach(() => { vi.spyOn(console, 'log').mockImplementation(() => {}) })
afterEach(() => { cleanup(); cleanup = () => {}; vi.restoreAllMocks() })

describe('what the node\'s page tells, as the report states it', () => {
  it('states the seven transactions a node signed as refused by their reasons, none as passed, with no address and no amount, once the page\'s reports are taken at the host\'s door', async () => {
    const { take, section, chain } = await registered()
    expect(take).toBeTypeOf('function')
    expect(section()?.['broadcasts']).toEqual({ allowed: 0, refused: {} })
    expect(section()?.['chainCalls']).toEqual({})
    for (const report of chain.reportsOf({ sendRawTransaction: { denied: 7 } }, SEVEN_REFUSED, 1_700_000_000_000)) take?.(report)
    expect(section()?.['chainCalls']).toEqual({ sendRawTransaction: { denied: 7 } })
    expect(section()?.['broadcasts']).toEqual({ allowed: 0, refused: { 'no-purchase': 3, 'other-call': 2, 'other-contract': 1, 'wrong-sender': 1 } })
    expect(JSON.stringify(section())).not.toMatch(new RegExp(`${ADDRESS.slice(2, 10)}|1700000`))
  })

  it('takes the reports of the Swarm node\'s own page only: another principal of the package has no taker, and a report that is not the chain\'s changes nothing', async () => {
    const { take, section, hooks } = await registered()
    expect(hooks.hostReportOf(integrationPrincipal(originOf(SWARM_PACKET), 'someone-else') as string)).toBeUndefined()
    const before = JSON.stringify(section())
    for (const report of [{}, { 'upload.0.phase': 'done', uploads: 1 }, { 'chain.fn': ADDRESS, 'chain.ok': 5 }, { address: ADDRESS, password: 'a'.repeat(48) }]) take?.(report)
    expect(JSON.stringify(section())).toBe(before)
  })

  it('states where the key stands as the page told it, and keeps it while the page counts', async () => {
    const { take, section, chain } = await registered()
    expect(section()).toMatchObject({ key: 'unused' })
    take?.(chain.keyReportOf('session'))
    expect(section()).toMatchObject({ key: 'session' })
    for (const report of chain.reportsOf({ blockNumber: { ok: 1 } }, { allowed: 0, refused: NO_REFUSALS }, 1)) take?.(report)
    expect(section()).toMatchObject({ key: 'session', chainCalls: { blockNumber: { ok: 1 } } })
    take?.(chain.keyReportOf('kept'))
    expect(section()).toMatchObject({ key: 'kept' })
  })

  it('keeps what the page counted before it restarted: the counts of the new load are added on top, never in place of what the old one counted', async () => {
    const { take, section, chain } = await registered()
    for (const report of chain.reportsOf({ getLogs: { timeout: 500 }, blockNumber: { ok: 900 } }, { allowed: 0, refused: { ...NO_REFUSALS, 'no-purchase': 3 } }, 1_700_000_000_000)) take?.(report)
    for (const report of chain.reportsOf({ blockNumber: { ok: 3 } }, { allowed: 0, refused: NO_REFUSALS }, 1_700_000_900_000)) take?.(report)
    expect(section()?.['chainCalls']).toEqual({ blockNumber: { ok: 903 }, getLogs: { timeout: 500 } })
    expect(section()?.['broadcasts']).toEqual({ allowed: 0, refused: { 'no-purchase': 3 } })
    for (const report of chain.reportsOf({ blockNumber: { ok: 3 } }, { allowed: 0, refused: { ...NO_REFUSALS, 'no-purchase': 1 } }, 1_700_000_900_000)) take?.(report)
    expect(section()?.['broadcasts']).toEqual({ allowed: 0, refused: { 'no-purchase': 4 } })
    expect(JSON.stringify(section())).not.toContain('1700000')
  })

  it('says a key an earlier version left in plain hex is still kept once the profile\'s folder holds it, and never what the key is', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'swarm-plain-key-'))
    try {
      expect((await registered(folder)).section()).toMatchObject({ plainLeft: false })
      mkdirSync(join(folder, SWARM_NODE_IDENTITY.name))
      writeFileSync(join(folder, SWARM_NODE_IDENTITY.name, 'identity.json'), JSON.stringify({ signing_key: '11'.repeat(32) }))
      const { section } = await registered(folder)
      expect(section()).toMatchObject({ plainLeft: true })
      expect(JSON.stringify(section())).not.toContain('1111')
    } finally {
      cleanup()
      rmSync(folder, { recursive: true, force: true })
    }
  })

  it('states where the node\'s API port stands from who the broker says listens on it, for the node\'s own principal', async () => {
    const { section } = await registered()
    expect(section()).not.toHaveProperty('apiPort')
    const nodes = await import('../../../../main/verifier/local-nodes.js')
    const { SWARM_API_PORT } = await import('../../integration/declaration.js')
    const seen: Array<[string, number]> = []
    let holder: 'page' | 'other' | 'nobody' = 'other'
    nodes.configureLocalNodes({ holder: (principal, port) => { seen.push([principal, port]); return holder } })
    expect(section()).toMatchObject({ apiPort: 'taken' })
    holder = 'page'
    expect(section()).toMatchObject({ apiPort: 'held' })
    holder = 'nobody'
    expect(section()).toMatchObject({ apiPort: 'not-held' })
    expect(seen.every(([principal, port]) => principal === PRINCIPAL && port === SWARM_API_PORT)).toBe(true)
    nodes.resetLocalNodes()
  })
})
