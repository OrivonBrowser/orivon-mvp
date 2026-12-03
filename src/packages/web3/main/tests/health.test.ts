import { describe, expect, it } from 'vitest'
import { WEB3_DECLARATION, WEB3_ROW_ID } from '../../integration/declaration.js'
import type { HostedCondition } from '../../../../integrations/lifetime.js'
import type { IntegrationEntry } from '../../../../integrations/registry-model.js'
import { createBuiltinHealth } from '../../../../main/integrations/builtin-health.js'
import type { HealthSources } from '../../../../main/integrations/builtin-health.js'
import { describeBuiltins } from '../../../../main/integrations/builtins/index.js'
import { builtinEnv } from '../../../../main/integrations/seed-builtins.js'
import { installed, seeded } from '../../../../main/integrations/tests/support.js'

const ETHEREUM = 'ETH_NET_0_1_READONLY'
const NAMES = 'NAMES_0_2_READONLY'

interface World {
  providers: ReadonlySet<string>
  hosted: Map<string, HostedCondition>
  entries: readonly IntegrationEntry[]
}

const shippedRow = (entries: readonly IntegrationEntry[]): IntegrationEntry => entries.find((entry) => entry.id === WEB3_ROW_ID) as IntegrationEntry
const installedRow = (entries: readonly IntegrationEntry[]): IntegrationEntry => entries.find((entry) => !entry.builtIn) as IntegrationEntry

function healthOf (w: World, row: (entries: readonly IntegrationEntry[]) => IntegrationEntry) {
  const sources: HealthSources = {
    settings: { get: () => undefined },
    lightClient: { view: () => ({ state: 'synced', summary: '' }), forcedOff: () => false },
    ipfs: { state: () => ({ state: 'ready', peers: 1 }) },
    swarm: { state: () => ({ state: 'ready', peers: 1 }) },
    nym: { state: () => ({ state: 'idle' }) },
    entries: () => w.entries,
    revocationOf: () => undefined,
    hasProvider: (code) => w.providers.has(code),
    hosted: (principal) => w.hosted.get(principal),
    onChange: () => () => {},
    now: () => 1000
  }
  return () => createBuiltinHealth(sources).healthOf(row(w.entries))
}

const worldOf = (...rows: ReturnType<typeof describeBuiltins>): World => ({ providers: new Set(), hosted: new Map(), entries: seeded(...rows) })
const shipped = describeBuiltins(builtinEnv()).filter((row) => row.id === WEB3_ROW_ID)

describe('the health of the built-in web3:// integration', () => {
  it('needs setup, saying there is no Ethereum node, while nothing answers the code it reads through', () => {
    const w = worldOf(...shipped)
    expect(healthOf(w, shippedRow)()).toEqual({ status: 'needs-setup', reason: 'no Ethereum node', code: ETHEREUM })
  })

  it('needs setup, saying there is no name resolver, when Ethereum answers and nothing looks up names', () => {
    const w = worldOf(...shipped)
    w.providers = new Set([ETHEREUM])
    expect(healthOf(w, shippedRow)()).toEqual({ status: 'needs-setup', reason: 'no name resolver', code: NAMES })
  })

  it('works once something answers each code it reads through', () => {
    const w = worldOf(...shipped)
    w.providers = new Set([ETHEREUM, NAMES])
    expect(healthOf(w, shippedRow)()).toEqual({ status: 'working' })
  })

  it('reads the same words an installed protocol with the same declaration reads, with and without a node', () => {
    const theirs = { entries: seeded(installed(WEB3_DECLARATION, 'web3')), providers: new Set<string>(), hosted: new Map<string, HostedCondition>() }
    const ours = worldOf(...shipped)
    expect(healthOf(ours, shippedRow)()).toEqual(healthOf(theirs, installedRow)())
    ours.providers = new Set([ETHEREUM, NAMES])
    theirs.providers = new Set([ETHEREUM, NAMES])
    expect(healthOf(ours, shippedRow)()).toEqual(healthOf(theirs, installedRow)())
  })

  it('says what its host says when the host fails, as an installed row does', () => {
    const w = worldOf(...shipped)
    w.providers = new Set([ETHEREUM, NAMES])
    const principal = shippedRow(w.entries).principal as string
    w.hosted.set(principal, { status: 'failing', reason: 'did not answer 3 times', since: 4_000, strikes: 3 })
    expect(healthOf(w, shippedRow)()).toEqual({ status: 'failing', reason: 'did not answer 3 times', since: 4_000, strikes: 3 })
  })
})
