// test:changed reads src/main/integration-host/ src/main/integrations/ src/main/preinstalled/
// The install's test of each node of the packet, started through the real pool of hosts the browser runs them in: every declaration of the packet opens its host
// under test, one after the other and all at once, and a host that cannot open says why.
import { describe, expect, it, vi } from 'vitest'
import type { Principal } from '../../../broker/policy/principal.js'
import type { LoaderStorage } from '../../../loader/index.js'
import { createHostPool } from '../../../main/integration-host/host-pool.js'
import type { HostPool } from '../../../main/integration-host/host-pool.js'
import { createHostProcess } from '../../../main/integration-host/host-process.js'
import { createNodeHosting } from '../../../main/integration-host/node-hosting.js'
import { fakePort, forkRig } from '../../../main/integration-host/tests/host-fakes.js'
import type { ChannelHub } from '../../../main/integration-host/channel-hub.js'
import type { IntegrationChannel } from '../../../main/integration-host/channel.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { NODES_DECLARATIONS, NODES_ORIGIN } from '../integration/declaration.js'

const HASH = `sha256:${'a'.repeat(64)}`
const registry = createStandardRegistry(OFFICIAL_MODULES as readonly StandardModule[])
const channel: IntegrationChannel = { call: async () => 'answer', receive: () => {}, close: () => {}, forget: () => true, provided: () => [], leftOut: async () => new Set() }
const hub: Pick<ChannelHub, 'channelFor' | 'expecting'> = { expecting: () => () => {}, channelFor: async () => channel }

function hostingOver (fork: Parameters<typeof createHostPool>[0]['fork']) {
  const pool: HostPool = createHostPool({ privateSession: false, fork, clearStorage: async () => {}, exitWaitMs: 50, setTimer: () => 0 })
  const hosting = createNodeHosting({
    host: () => ({ startUnderTest: async (spec) => await pool.acquire(spec.principal, () => spec), end: async (principal: Principal) => { await pool.end(principal) } }),
    hub: () => hub,
    storage: () => ({}) as unknown as LoaderStorage,
    registry
  })
  return { pool, hosting }
}

describe('the nodes packet\'s nodes started for the install\'s tests', () => {
  it('opens a host for each declaration, one after the other, and ends each before the next', async () => {
    const forks = forkRig()
    const { hosting } = hostingOver(forks.fork)
    for (const declaration of NODES_DECLARATIONS) {
      const started = await hosting.start({ origin: NODES_ORIGIN, declaration, bundleHash: HASH })
      expect(started.ok, `${declaration.id}: ${started.ok ? '' : started.reason}`).toBe(true)
      if (started.ok) await started.end()
    }
    expect(forks.fork).toHaveBeenCalledTimes(NODES_DECLARATIONS.length)
    expect(forks.fork.mock.calls.map(([spec]) => spec.kind)).toEqual(NODES_DECLARATIONS.map(() => 'install-check'))
  })

  it('opens every declaration at once, and again after each host left, whatever the number of hosts already running: a start is never refused for room', async () => {
    const forks = forkRig()
    const { hosting } = hostingOver(forks.fork)
    const rounds = 6
    for (let round = 0; round < rounds; round++) {
      const started = await Promise.all(NODES_DECLARATIONS.map(async (declaration) => await hosting.start({ origin: NODES_ORIGIN, declaration, bundleHash: HASH })))
      expect(started.map((each) => each.ok)).toEqual(NODES_DECLARATIONS.map(() => true))
      for (const each of started) if (each.ok) await each.end()
    }
    expect(forks.fork).toHaveBeenCalledTimes(rounds * NODES_DECLARATIONS.length)
  })

  it('says why a host could not open: the page\'s own words, not a bare failure', async () => {
    const fork = vi.fn(() => createHostProcess({ open: async () => await Promise.reject(new Error('the page did not load: ERR_FAILED')), channel: () => ({ port1: fakePort(), port2: 'port2' }) }))
    const { hosting } = hostingOver(fork)
    const [declaration] = NODES_DECLARATIONS
    const started = await hosting.start({ origin: NODES_ORIGIN, declaration: declaration!, bundleHash: HASH })
    expect(started).toEqual({ ok: false, reason: 'the page did not load: ERR_FAILED' })
  })
})
