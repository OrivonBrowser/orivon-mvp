// Whatever a check does, it starts, clears and ends the test principal alone: no path of the node hosting, the failure paths included, can start or end the principal of an installed integration or of the site's own copy of it.
import { describe, expect, it, vi } from 'vitest'
import { fail } from '../../../broker/errors.js'
import { integrationPrincipal, parseTestPrincipal, testPrincipal } from '../../../broker/policy/principal.js'
import type { Principal } from '../../../broker/policy/principal.js'
import type { NetworkNodeIntegration } from '../../../contracts/index.js'
import type { LoaderStorage } from '../../../loader/index.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { ORIGIN } from '../../integrations/tests/support.js'
import type { ChannelHub } from '../channel-hub.js'
import type { IntegrationChannel } from '../channel.js'
import type { AcquireResult, HostSpec } from '../host-pool.js'
import type { HostProcessAdapter } from '../host-process.js'
import * as installedSpecs from '../installed-host-spec.js'
import { createNodeHosting } from '../node-hosting.js'

// The real spec builder, unless a test makes it name another principal to show what the hosting does with one.
vi.mock('../installed-host-spec.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../installed-host-spec.js')>()
  return { ...actual, checkedHostSpec: vi.fn(actual.checkedHostSpec) }
})

const HASH = 'sha256:' + 'b'.repeat(64)
const registry = createStandardRegistry(OFFICIAL_MODULES as readonly StandardModule[])
const declaration: NetworkNodeIntegration = { type: 'network-node', id: 'node', name: 'Node', codes: ['ETH_NET_0_1_READONLY'], entry: 'node.html' }
const installed = integrationPrincipal(ORIGIN, 'node') as Principal
const tested = testPrincipal(ORIGIN, 'node') as Principal

interface Calls {
  readonly expecting: Principal[]
  readonly started: Principal[]
  readonly ended: Principal[]
  readonly channels: Principal[]
}

/** The hosting over a pool and a hub that record every principal they are asked about; each step may be made to fail. */
function rig (fails: { start?: AcquireResult, channel?: boolean, end?: boolean } = {}): { readonly hosting: ReturnType<typeof createNodeHosting>, readonly calls: Calls } {
  const calls: Calls = { expecting: [], started: [], ended: [], channels: [] }
  const hub: Pick<ChannelHub, 'channelFor' | 'expecting'> = {
    expecting: (who) => { calls.expecting.push(who); return () => {} },
    channelFor: async (who) => {
      calls.channels.push(who)
      if (fails.channel === true) throw fail('unavailable', 'no channel')
      return {} as IntegrationChannel
    }
  }
  const hosting = createNodeHosting({
    host: () => ({
      startUnderTest: async (spec: HostSpec) => { calls.started.push(spec.principal); return fails.start ?? { ok: true as const, adapter: {} as HostProcessAdapter } },
      end: async (who) => { calls.ended.push(who); if (fails.end === true) throw new Error('did not exit') }
    }),
    hub: () => hub,
    storage: () => ({}) as unknown as LoaderStorage,
    registry,
    now: () => 1_000
  })
  return { hosting, calls }
}

const everyPrincipal = (calls: Calls): Principal[] => [...calls.expecting, ...calls.started, ...calls.ended, ...calls.channels]

describe('the node hosting of an install\'s or an update\'s check', () => {
  it.each([
    ['its host starts and the check ends it', {}],
    ['the pool refuses the host', { start: { ok: false, reason: 'closed' } as AcquireResult }],
    ['its channel cannot be had', { channel: true }],
    ['the session cannot be cleared before it starts', { end: true }]
  ])('names no principal but the test principal when %s', async (_words, fails) => {
    const { hosting, calls } = rig(fails)
    const started = await hosting.start({ origin: ORIGIN, declaration, bundleHash: HASH })
    if (started.ok) await started.end().catch(() => undefined)
    const named = everyPrincipal(calls)
    expect(named.length).toBeGreaterThan(0)
    for (const who of named) expect(parseTestPrincipal(who), who).not.toBeNull()
    expect(named).not.toContain(installed)
    expect(calls.ended).toContain(tested)
  })

  it('is told no way to ask for the installed principal: a start that asks for it is refused by the type and runs under the test principal alone', async () => {
    const { hosting, calls } = rig()
    // @ts-expect-error a check has no way to ask for the installed integration's principal, so this fails to compile when a field that could comes back
    const started = await hosting.start({ origin: ORIGIN, declaration, bundleHash: HASH, underTest: false })
    expect(started.ok).toBe(true)
    expect(calls.started).toEqual([tested])
    expect(calls.ended).toEqual([tested])
    expect(everyPrincipal(calls)).not.toContain(installed)
  })

  it.each([
    ['an installed integration or the site\'s own copy of it', installed],
    ['a site', ORIGIN],
    ['the browser', 'internal:browser']
  ])('refuses to start, clear or end anything for a spec that names the principal of %s, as a spec builder that went wrong would give', async (_words, named) => {
    vi.mocked(installedSpecs.checkedHostSpec).mockReturnValueOnce({ principal: named, origin: ORIGIN, declarationId: 'node', kind: 'install-check', allowedInPrivate: false, background: false, tunnel: false, egress: false, entryUrl: `${ORIGIN}/node.html`, source: { storage: {} as unknown as LoaderStorage, bundleHash: HASH } })
    const { hosting, calls } = rig()
    expect(await hosting.start({ origin: ORIGIN, declaration, bundleHash: HASH })).toEqual({ ok: false, reason: 'its host would not run under the test principal' })
    expect(everyPrincipal(calls)).toEqual([])
  })
})
