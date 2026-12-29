// An integration the start leaves unregistered because a code it provides has no definition this run is not started either: no host of it runs, so no call of a code it
// provides reaches it, and the browser says it is not started in the report with the same truth. The real pool, hub and provider run over the rules of a start.
import { afterEach, describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { LoaderStorage } from '../../../loader/index.js'
import { createRig } from '../../integrations/tests/install-rig.js'
import type { Rig } from '../../integrations/tests/install-rig.js'
import { MODULES, standardsWith } from '../../integrations/tests/plan-support.js'
import { recheckInstalledRules } from '../../integrations/rules-at-start.js'
import { setPrivateWindows } from '../../../integrations/registry-edit.js'
import { ORIGIN, grantFor, installed, nodeDeclaration } from '../../integrations/tests/support.js'
import { createIntegrationProvider } from '../../standards/integration-provider.js'
import { createChannelHub } from '../channel-hub.js'
import { createHostPool } from '../host-pool.js'
import { installedHostSpec } from '../installed-host-spec.js'
import { createRemovalHold } from '../removal-hold.js'
import { forkRig } from './host-fakes.js'

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

const PRINCIPAL = integrationPrincipal(ORIGIN, 'price') ?? ''
const BUNDLES = {} as unknown as LoaderStorage
const PRICE = 'ETH_PRICE_0_1'
const declaration = { ...nodeDeclaration('price', ['QUOTE_0_1@bisq.eth', PRICE]), entry: 'node.html', capabilities: {} }

/**
 * A start over the installed node: the rules of a start with the codes `defined` adds to the browser's own, a hold the start refuses into, and the pool, hub and provider a call goes through.
 * In a private window the node is one the person allowed there, and the window is opened over the profile that holds it.
 */
function start (defined: Parameters<typeof standardsWith>[0], privateSession = false) {
  const profile = createRig()
  rigs.push(profile)
  expect(profile.integrations.install(installed(declaration, 'QUOTE_0_1@bisq.eth')).ok).toBe(true)
  profile.integrations.grants.put(grantFor(declaration, ORIGIN, { bundleHash: 'b'.repeat(64), uses: [] }))
  const rowId = profile.integrations.entries().find((entry) => entry.principal === PRINCIPAL)?.id ?? ''
  expect(profile.integrations.change((entries) => setPrivateWindows(entries, rowId, true)).ok).toBe(true)
  const made = privateSession ? createRig({ privateSession: true, userData: profile.userData }) : profile
  if (privateSession) rigs.push(made)
  const hold = createRemovalHold()
  const specOf = hold.except((principal: string) => installedHostSpec(made.integrations, BUNDLES, principal, () => [], true))
  const forks = forkRig()
  const attached: { hub?: ReturnType<typeof createChannelHub> } = {}
  const pool = createHostPool({ privateSession, fork: (spec) => attached.hub!.attach(spec.principal, forks.fork(spec), spec.route, spec.kind), clearStorage: async () => {}, exitWaitMs: 50 })
  const hub = createChannelHub({
    start: async (principal) => await pool.acquire(principal, () => specOf(principal)),
    principalOfPort: pool.principalOfPort,
    routeOfPort: pool.routeOfPort,
    broker: () => undefined,
    router: () => undefined,
    declared: () => ({ provides: [PRICE], uses: [] }),
    registry: { functionsFor: () => [], groupsFor: () => [], lookup: () => null },
    strike: () => {},
    mayRun: () => true
  })
  attached.hub = hub
  const provider = createIntegrationProvider({
    principal: PRINCIPAL,
    name: 'PRICE',
    where: 'a hidden page',
    codes: ['ETH_PRICE_0_1'],
    channelFor: hub.channelFor,
    partiesOf: () => ({ caller: 'https://shop.example' }),
    registry: { checkResult: () => ({ ok: true }) as never, lookup: () => null },
    strike: () => {}
  })
  const spec = (): ReturnType<typeof specOf> => specOf(PRINCIPAL)
  const recheck = (): ReturnType<typeof recheckInstalledRules> =>
    recheckInstalledRules({ integrations: made.integrations, standards: standardsWith(defined), use: made.use, refuseStarts: hold.refuse, log: () => {} })
  const call = async (): Promise<unknown> => await provider.call(PRICE, 'price', [], { depth: 1, deadlineAt: Number.POSITIVE_INFINITY, signal: new AbortController().signal })
  return { forks, spec, recheck, call }
}

describe('an integration whose provided code is not defined at start', () => {
  it('starts no host and answers its other code unavailable, and a start that holds the definition starts it', async () => {
    const first = start([])
    expect(first.spec(), 'the premise: nothing but the start decides that no host runs').not.toBeNull()
    expect([...first.recheck().notRegistered]).toEqual([PRINCIPAL])
    expect(first.spec()).toBeNull()
    await expect(first.call()).rejects.toMatchObject({ code: 'unavailable' })
    expect(first.forks.fork).not.toHaveBeenCalled()
    const next = start(Object.values(MODULES))
    expect(next.recheck().notRegistered.size).toBe(0)
    expect(next.spec()).not.toBeNull()
  })

  it('starts no host in a private window either, whatever the profile holds', async () => {
    const window = start([], true)
    expect(window.spec(), 'the premise: the node is one the person allowed in private windows').not.toBeNull()
    expect([...window.recheck().notRegistered]).toEqual([PRINCIPAL])
    expect(window.spec()).toBeNull()
    await expect(window.call()).rejects.toMatchObject({ code: 'unavailable' })
    expect(window.forks.fork).not.toHaveBeenCalled()
  })
})
