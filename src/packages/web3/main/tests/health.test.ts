import { describe, expect, it } from 'vitest'
import { WEB3_DECLARATION, WEB3_ORIGIN, WEB3_ROW_ID } from '../../integration/declaration.js'
import type { HostedCondition } from '../../../../integrations/lifetime.js'
import type { IntegrationEntry } from '../../../../integrations/registry-model.js'
import { createBuiltinHealth } from '../../../../main/integrations/builtin-health.js'
import type { HealthSources } from '../../../../main/integrations/builtin-health.js'
import { installed, seeded } from '../../../../main/integrations/tests/support.js'

const ETHEREUM = 'ETH_NET_0_1_READONLY'
const NAMES = 'NAMES_0_2_READONLY'

interface World {
  providers: ReadonlySet<string>
  hosted: Map<string, HostedCondition>
  entries: readonly IntegrationEntry[]
}

/** The row the first start adds for the packet: an installed protocol row at the packet's origin, from the declaration it carries. */
const packetRow = (entries: readonly IntegrationEntry[]): IntegrationEntry => entries.find((entry) => entry.id === WEB3_ROW_ID) as IntegrationEntry

const world = (): World => ({ providers: new Set(), hosted: new Map(), entries: seeded(installed(WEB3_DECLARATION, 'web3', WEB3_ORIGIN)) })

function healthOf (w: World): () => ReturnType<ReturnType<typeof createBuiltinHealth>['healthOf']> {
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
  return () => createBuiltinHealth(sources).healthOf(packetRow(w.entries))
}

describe('the health of the web3:// row the packet adds', () => {
  it('is an added row, at the origin of the packet', () => {
    const row = packetRow(world().entries)
    expect(row.builtIn).toBe(false)
    expect(row.origin).toBe(WEB3_ORIGIN)
    expect(row.principal).toBe(`integration:${WEB3_ORIGIN}#web3`)
  })

  it('needs setup, saying there is no Ethereum node, while nothing answers the code it reads through', () => {
    expect(healthOf(world())()).toEqual({ status: 'needs-setup', reason: 'no Ethereum node', code: ETHEREUM })
  })

  it('needs setup, saying there is no name resolver, when Ethereum answers and nothing looks up names', () => {
    const w = world()
    w.providers = new Set([ETHEREUM])
    expect(healthOf(w)()).toEqual({ status: 'needs-setup', reason: 'no name resolver', code: NAMES })
  })

  it('works once something answers each code it reads through', () => {
    const w = world()
    w.providers = new Set([ETHEREUM, NAMES])
    expect(healthOf(w)()).toEqual({ status: 'working' })
  })

  it('says what its host says when the host fails', () => {
    const w = world()
    w.providers = new Set([ETHEREUM, NAMES])
    w.hosted.set(packetRow(w.entries).principal as string, { status: 'failing', reason: 'did not answer 3 times', since: 4_000, strikes: 3 })
    expect(healthOf(w)()).toEqual({ status: 'failing', reason: 'did not answer 3 times', since: 4_000, strikes: 3 })
  })
})
