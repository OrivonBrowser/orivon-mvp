import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { TEST_HOST_MARK, integrationPrincipal, testPrincipal } from '../../../broker/policy/principal.js'
import type { Integration } from '../../../contracts/index.js'
import { isVerifiedImplementation } from '../../../integrations/grant-record.js'
import { appRootDirectoryName } from '../../../loader/index.js'
import type { ConformanceInvoke } from '../../../standards/conformance.js'
import type { IntegrationIdentity } from '../../../trust/integration-subject.js'
import type { LoaderStorage } from '../../../loader/index.js'
import type { ChannelHub } from '../../integration-host/channel-hub.js'
import type { IntegrationChannel } from '../../integration-host/channel.js'
import { createNodeHosting } from '../../integration-host/node-hosting.js'
import { setup, specOf as hostSpecOf } from '../../integration-host/tests/host-pool-rig.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { componentLogicFiles } from '../../../../test/apps/integrations/component-logic/site.mjs'
import { createInstallRunner } from '../install-runner.js'
import type { InstallRunResult } from '../install-runner.js'
import type { NodeHosting, NodeStart, StartedNode } from '../node-hosting.js'
import { recordedHosting } from './check-hosting-rig.js'
import { ORIGIN, TRADE, createRig, sha256, standardDeclaration, tradeFile } from './install-rig.js'
import type { Rig } from './install-rig.js'

const READONLY = 'ETH_NET_0_1_READONLY'
const rigs: Rig[] = []
const rig = (...args: Parameters<typeof createRig>): Rig => { const made = createRig(...args); rigs.push(made); return made }
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

const node = (id: string, codes: string[] = [READONLY], over: Record<string, unknown> = {}): Integration =>
  ({ type: 'network-node', id, name: `Node ${id}`, codes, entry: 'node.html', ...over }) as Integration
const files = { 'node.html': '<!doctype html><title>node</title>' }
const principalOf = (id: string): string => integrationPrincipal(ORIGIN, id) ?? ''
const refusalCodes = (result: InstallRunResult): readonly string[] => result.outcome === 'refused' ? result.refusals.map((refusal) => refusal.code) : []
const bundleDirectory = (made: Rig): string => join(made.userData, 'integrations', 'bundles', appRootDirectoryName(ORIGIN))

/** What a correct node does with the vectors that can be tried without a network: refuse the address that is none, and a range that is too wide. */
const correct = async (_code: string, fn: string): Promise<unknown> => {
  throw Object.assign(new Error(fn), { code: fn === 'getLogs' ? 'limit' : 'invalid' })
}

interface Fake {
  readonly nodes: NodeHosting
  readonly started: NodeStart[]
  readonly ended: string[]
  readonly asked: string[]
  /** What the registry, the records and the pinned bundle held when each host started. */
  readonly seen: Array<{ readonly record: unknown, readonly pinned: string | undefined, readonly rows: number }>
}

function fakeNodes (made: Rig, answer: (code: string, fn: string, args: readonly unknown[]) => Promise<unknown> = correct, over: { refuseStart?: boolean, failEnd?: boolean } = {}): Fake {
  const started: NodeStart[] = []
  const ended: string[] = []
  const asked: string[] = []
  const seen: Fake['seen'] = []
  const nodes: NodeHosting = {
    start: async (request): Promise<StartedNode> => {
      started.push(request)
      seen.push({ record: made.integrations.grants.get(principalOf(request.declaration.id)), pinned: await made.bundles.pinnedHash(request.origin), rows: made.integrations.entries().filter((entry) => !entry.builtIn).length })
      if (over.refuseStart === true) return { ok: false, reason: 'closed' }
      return {
        ok: true,
        invokeFor: (code): ConformanceInvoke => async (fn, args) => { asked.push(`${request.declaration.id}:${code}.${fn}`); return await answer(code, fn, args) },
        end: async () => {
          ended.push(request.declaration.id)
          if (over.failEnd === true) throw new Error('the host did not exit')
        }
      }
    }
  }
  return { nodes, started, ended, asked, seen }
}

/** A runner whose gate is the production one and whose nodes are the fake. */
function runnerOf (made: Rig, fake: Fake | undefined) {
  return createInstallRunner({ ...made.deps, ...(fake === undefined ? {} : { nodes: fake.nodes }) })
}

/** Nothing of the install is left anywhere. */
function expectUntouched (made: Rig): void {
  expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
  expect(made.integrations.grants.list()).toEqual([])
  expect(made.ledger.granted(principalOf('a'))).toEqual([])
  expect(existsSync(join(bundleDirectory(made), 'pin.json'))).toBe(false)
  expect(existsSync(join(bundleDirectory(made), 'staging'))).toBe(false)
}

describe('what the question says about a node\'s connection', () => {
  const ATTILA = { level: 2 as const, by: 'Attila' }

  it('asks about the integration under the identity its row will have, before the question, and tells the person', async () => {
    const made = rig({ site: { integrations: [node('a')], files } })
    const asked: IntegrationIdentity[] = []
    const runner = createInstallRunner({ ...made.deps, nodes: fakeNodes(made).nodes, connectionOf: async (identity) => { asked.push(identity); return ATTILA } })
    const result = await runner.install({ hintedUrl: ORIGIN })
    expect(asked).toEqual([{ kind: 'pinned', bundleHash: result.outcome === 'installed' ? result.bundleHash : '', declarationId: 'a' }])
    expect(made.asked[0]?.facts).toContain('Integration: L2 by Attila')
  })

  it('says Not rated when nobody rated the content, when the answer fails, and when this build cannot ask', async () => {
    for (const connectionOf of [async () => 'not rated' as const, async () => { throw new Error('offline') }, undefined]) {
      const made = rig({ site: { integrations: [node('a')], files } })
      await createInstallRunner({ ...made.deps, nodes: fakeNodes(made).nodes, ...(connectionOf === undefined ? {} : { connectionOf }) }).install({ hintedUrl: ORIGIN })
      expect(made.asked[0]?.facts).toContain('Integration: Not rated')
    }
  })

  it('does not ask about the content of an integration that is not a node, even when it brings files', async () => {
    const file = tradeFile()
    const made = rig({ site: { integrations: [standardDeclaration(file)], files: { 'trade.json': file } } })
    const asked: IntegrationIdentity[] = []
    await createInstallRunner({ ...made.deps, connectionOf: async (identity) => { asked.push(identity); return ATTILA } }).install({ hintedUrl: ORIGIN })
    expect(asked).toEqual([])
    expect(made.asked[0]?.facts?.some((fact) => fact.startsWith('Integration'))).toBe(false)
  })
})

describe('adding a node that runs as a page', () => {
  it('reads the file of an item checked after a node from the pin the node\'s tests made', async () => {
    const trade = tradeFile()
    const made = rig({ site: { integrations: [node('a'), standardDeclaration(trade)], files: { ...files, 'trade.json': trade } } })
    const result = await runnerOf(made, fakeNodes(made)).install({ hintedUrl: ORIGIN })
    expect(result).toMatchObject({ outcome: 'installed' })
    expect(made.registry.view.lookup('TRADE_0_1@' + new URL(ORIGIN).hostname)).not.toBeNull()
  })

  it('starts its host over the pinned bundle before the question, runs the vectors of its groups through the host, ends the host, and records what passed', async () => {
    const made = rig({ site: { integrations: [node('a')], files } })
    const fake = fakeNodes(made)
    const result = await runnerOf(made, fake).install({ hintedUrl: ORIGIN })
    expect(result).toMatchObject({ outcome: 'installed', ids: [`${ORIGIN}#a`] })
    expect(fake.started).toHaveLength(1)
    expect(fake.started[0]).toMatchObject({ origin: ORIGIN, bundleHash: result.outcome === 'installed' ? result.bundleHash : '' })
    expect(fake.asked).toEqual([`a:${READONLY}.getBalance`, `a:${READONLY}.getLogs`])
    expect(fake.ended).toEqual(['a'])
    // The host ran with the bundle pinned, before any row or record of the node existed, and before anyone was asked.
    expect(fake.seen).toEqual([{ record: undefined, pinned: fake.started[0]?.bundleHash, rows: 0 }])
    expect(made.integrations.grants.get(principalOf('a'))?.conformance).toEqual({ passed: 5, answered: 0, ran: 5, skipped: 4, failed: [], at: 1234 })
    expect(made.asked[0]?.facts).toContain('Checked: 5 tests passed')
  })

  it('says it passed its tests without the badge when it answered only refusals', async () => {
    const made = rig({ site: { integrations: [node('a')], files } })
    await runnerOf(made, fakeNodes(made)).install({ hintedUrl: ORIGIN })
    expect(isVerifiedImplementation(made.integrations.grants.get(principalOf('a'))?.conformance)).toBe(false)
  })

  it('runs the send vector too for a node declared for the whole code', async () => {
    const made = rig({ site: { integrations: [node('a', ['ETH_NET_0_1'])], files } })
    const fake = fakeNodes(made)
    await runnerOf(made, fake).install({ hintedUrl: ORIGIN })
    expect(fake.asked).toEqual(['a:ETH_NET_0_1.getBalance', 'a:ETH_NET_0_1.getLogs', 'a:ETH_NET_0_1.sendRawTransaction'])
  })

  it('refuses a node that fails a test, says which code, and leaves nothing behind: no host, no row, no record, no bundle', async () => {
    const made = rig({ site: { integrations: [node('a')], files } })
    const fake = fakeNodes(made, async () => ({ made: 'up' }))
    const result = await runnerOf(made, fake).install({ hintedUrl: ORIGIN })
    expect(refusalCodes(result)).toEqual(['conformance-failed'])
    expect(result.outcome === 'refused' ? result.refusals[0]?.words : '').toBe(`Node a did not pass the tests for ${READONLY}: 2 of 5 failed.`)
    expect(fake.ended).toEqual(['a'])
    expect(made.asked).toHaveLength(0)
    expectUntouched(made)
  })

  it('keeps the bundle another integration of the site runs from when it refuses a node', async () => {
    const made = rig({ site: { integrations: [node('a'), node('b')], files } })
    const good = fakeNodes(made)
    expect(await runnerOf(made, good).install({ hintedUrl: ORIGIN, ids: ['a'] })).toMatchObject({ outcome: 'installed' })
    const pinned = await made.bundles.pinnedHash(ORIGIN)
    const bad = fakeNodes(made, async () => 'wrong')
    const result = await runnerOf(made, bad).install({ hintedUrl: ORIGIN, ids: ['b'] })
    expect(refusalCodes(result)).toEqual(['conformance-failed'])
    expect(bad.ended).toEqual(['b'])
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(pinned)
    expect(existsSync(join(bundleDirectory(made), 'pin.json'))).toBe(true)
    expect(made.integrations.entries().filter((entry) => !entry.builtIn).map((entry) => entry.id)).toEqual([`${ORIGIN}#a`])
    expect(made.integrations.grants.get(principalOf('b'))).toBeUndefined()
  })

  it('refuses the whole question when one of two nodes fails, and ends the host of the one that passed too', async () => {
    const made = rig({ site: { integrations: [node('a'), node('b')], files } })
    const fake = fakeNodes(made, async (code, fn) => fake.asked.at(-1)?.startsWith('b:') === true ? 'wrong' : await correct(code, fn))
    const result = await runnerOf(made, fake).install({ hintedUrl: ORIGIN })
    expect(refusalCodes(result)).toEqual(['conformance-failed'])
    expect(fake.ended).toEqual(['a', 'b'])
    expect(made.asked).toHaveLength(0)
    expectUntouched(made)
  })

  it('refuses a node whose host does not start, with nothing left behind', async () => {
    const made = rig({ site: { integrations: [node('a')], files } })
    const fake = fakeNodes(made, correct, { refuseStart: true })
    const result = await runnerOf(made, fake).install({ hintedUrl: ORIGIN })
    expect(refusalCodes(result)).toEqual(['node-not-started'])
    expect(result.outcome === 'refused' ? result.refusals[0]?.words : '').toBe('Orivon could not start Node a to test it, so it is not added.')
    // The host's own reason travels with the refusal, for a report and the log, and never in the words the question shows.
    expect(result.outcome === 'refused' ? (result.refusals[0] as { detail?: string }).detail : '').toBe('closed')
    expectUntouched(made)
  })

  it('refuses a node that passed but whose host would not leave, since its session could not be cleared', async () => {
    const made = rig({ site: { integrations: [node('a')], files } })
    const fake = fakeNodes(made, correct, { failEnd: true })
    const result = await runnerOf(made, fake).install({ hintedUrl: ORIGIN })
    expect(refusalCodes(result)).toEqual(['node-not-stopped'])
    expectUntouched(made)
  })

  it('refuses a node when this build has no way to test it, rather than add it unchecked', async () => {
    const made = rig({ site: { integrations: [node('a')], files } })
    const result = await runnerOf(made, undefined).install({ hintedUrl: ORIGIN })
    expect(refusalCodes(result)).toEqual(['node-unchecked'])
    expectUntouched(made)
  })

  it('takes the host and the bundle back when the person says no', async () => {
    const made = rig({ site: { integrations: [node('a')], files } })
    made.script.press = 0
    const fake = fakeNodes(made)
    expect(await runnerOf(made, fake).install({ hintedUrl: ORIGIN })).toEqual({ outcome: 'cancelled' })
    expect(fake.ended).toEqual(['a'])
    expectUntouched(made)
  })

  it('takes the bundle back when a later step fails, as it does for every other integration', async () => {
    const made = rig({ site: { integrations: [node('a')], files } })
    made.integrations.change = () => ({ ok: false, reason: 'not-saved' })
    const fake = fakeNodes(made)
    expect(refusalCodes(await runnerOf(made, fake).install({ hintedUrl: ORIGIN }))).toEqual(['not-saved'])
    expect(fake.ended).toEqual(['a'])
    expectUntouched(made)
  })

  it('starts no host for an integration that is not a page node', async () => {
    const made = rig({ site: { integrations: [{ type: 'search', id: 'search', name: 'Search', url: 'https://search.example/?q=%s' }] } })
    const fake = fakeNodes(made)
    expect(await runnerOf(made, fake).install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    expect(fake.started).toEqual([])
  })

  it('starts the host of a Crypto of a coin the build tests with the network that coin\'s test describes, and a node with none', async () => {
    const crypto = { type: 'crypto', id: 'coin', name: 'Coin', codes: ['ETH_0_1'], hosting: 'page', entry: 'coin.html', uses: [{ code: READONLY, why: 'Reads the chain.' }] } as Integration
    const made = rig({ site: { integrations: [crypto], files: { 'coin.html': '<!doctype html><title>coin</title>' } } })
    const fake = fakeNodes(made)
    await runnerOf(made, fake).install({ hintedUrl: ORIGIN })
    expect(fake.started.map((start) => Object.keys(start.networks ?? {}))).toEqual([[READONLY]])
    const plain = rig({ site: { integrations: [node('a')], files } })
    const other = fakeNodes(plain)
    await runnerOf(plain, other).install({ hintedUrl: ORIGIN })
    expect(other.started.map((start) => start.networks)).toEqual([undefined])
  })
})

describe('adding a node that runs as a component', () => {
  const MODULE = 'logic/component-logic.wasm'
  const committed = componentLogicFiles()
  /** The site's own standard for the code, with a vector that only the node itself can answer. */
  const standardFile = (): string => {
    const module = moduleJson()
    module.code = TRADE
    module.behaviour.vectors.push({ fn: 'getBlockHeight', args: [], expect: { kind: 'equals', value: 7 } })
    return JSON.stringify(module)
  }
  const wasm = (over: Record<string, unknown> = {}): Integration =>
    ({ type: 'network-node', id: 'wasm', name: 'Wasm node', codes: [TRADE], hosting: 'component', module: MODULE, hash: sha256(committed[MODULE] as Uint8Array), ...over }) as Integration
  const siteOf = (integrations: readonly Integration[]) => ({ integrations, files: { ...committed, 'trade.json': standardFile() } })
  const standard = (): Integration => standardDeclaration(standardFile())
  const heightIs = (height: number) => async (_code: string, fn: string): Promise<unknown> => {
    if (fn === 'getBlockHeight') return height
    throw Object.assign(new Error(fn), { code: 'invalid' })
  }

  it('is tested against the code its own site defines in the same install, whichever the order in the manifest', async () => {
    for (const order of [[standard(), wasm()], [wasm(), standard()]]) {
      const made = rig({ site: siteOf(order) })
      const fake = fakeNodes(made, heightIs(7))
      const result = await runnerOf(made, fake).install({ hintedUrl: ORIGIN })
      expect(result).toMatchObject({ outcome: 'installed' })
      expect(fake.asked).toEqual([`wasm:${TRADE}.getBlockHeight`])
      expect(fake.ended).toEqual(['wasm'])
      expect(fake.started[0]?.registry?.functionsFor(TRADE)).toContain('getBlockHeight')
      expect(made.integrations.grants.get(principalOf('wasm'))?.conformance).toEqual({ passed: 2, answered: 1, ran: 2, skipped: 1, failed: [], at: 1234 })
      expect(isVerifiedImplementation(made.integrations.grants.get(principalOf('wasm'))?.conformance)).toBe(true)
      expect(made.asked[0]?.facts).toContain('Checked: 2 tests passed')
      expect(made.registry.view.lookup(TRADE)).not.toBeNull()
    }
  })

  it('tests a second component node of the site after the first one pinned the bundle, reading its module from the pin', async () => {
    const made = rig({ site: siteOf([standard(), wasm(), wasm({ id: 'wasm2', name: 'Second wasm node' })]) })
    const fake = fakeNodes(made, heightIs(7))
    const result = await runnerOf(made, fake).install({ hintedUrl: ORIGIN })
    expect(result).toMatchObject({ outcome: 'installed' })
    expect(fake.ended).toEqual(['wasm', 'wasm2'])
    expect(made.integrations.entries().filter((entry) => !entry.builtIn).map((entry) => entry.id).sort()).toHaveLength(3)
  })

  it('is refused when the component answers other than the standard says, and nothing of the site is left: no host, no row, no standard, no bundle', async () => {
    const made = rig({ site: siteOf([standard(), wasm()]) })
    const fake = fakeNodes(made, heightIs(8))
    const result = await runnerOf(made, fake).install({ hintedUrl: ORIGIN })
    expect(refusalCodes(result)).toEqual(['conformance-failed'])
    expect(result.outcome === 'refused' ? result.refusals[0]?.words : '').toBe(`Wasm node did not pass the tests for ${TRADE}: 1 of 2 failed.`)
    expect(fake.ended).toEqual(['wasm'])
    expect(made.asked).toHaveLength(0)
    expect(made.registry.view.lookup(TRADE)).toBeNull()
    expectUntouched(made)
  })

  it('is refused when its module is not the file its declaration names, before any host is started', async () => {
    const made = rig({ site: siteOf([standard(), wasm({ hash: 'a'.repeat(64) })]) })
    const fake = fakeNodes(made, heightIs(7))
    expect(refusalCodes(await runnerOf(made, fake).install({ hintedUrl: ORIGIN }))).toEqual(['module-hash'])
    expect(fake.started).toEqual([])
    expectUntouched(made)
  })

  it('is refused when its host cannot be started, or cannot be ended, and when this build has no way to test it', async () => {
    const stuck = rig({ site: siteOf([standard(), wasm()]) })
    expect(refusalCodes(await runnerOf(stuck, fakeNodes(stuck, heightIs(7), { refuseStart: true })).install({ hintedUrl: ORIGIN }))).toEqual(['node-not-started'])
    expectUntouched(stuck)
    const lingering = rig({ site: siteOf([standard(), wasm()]) })
    expect(refusalCodes(await runnerOf(lingering, fakeNodes(lingering, heightIs(7), { failEnd: true })).install({ hintedUrl: ORIGIN }))).toEqual(['node-not-stopped'])
    expectUntouched(lingering)
    const blind = rig({ site: siteOf([standard(), wasm()]) })
    expect(refusalCodes(await runnerOf(blind, undefined).install({ hintedUrl: ORIGIN }))).toEqual(['node-unchecked'])
    expectUntouched(blind)
  })

  it('reads the code from the browser\'s own standards when the install brings no standard of it', async () => {
    const made = rig({ site: siteOf([standard(), wasm()]) })
    made.registry.install(JSON.parse(standardFile()), { official: false, host: ORIGIN })
    const fake = fakeNodes(made, heightIs(7))
    await runnerOf(made, fake).install({ hintedUrl: ORIGIN, ids: ['wasm'] })
    expect(fake.started[0]?.registry?.lookup(TRADE)?.code).toBe(TRADE)
  })
})

describe('the host an install starts to test a node', () => {
  it('runs every node of a first install under that node\'s own test principal, whatever the number of nodes, and starts, clears and ends no installed principal', async () => {
    const made = rig({ site: { integrations: [node('a'), node('b')], files } })
    const recorded = recordedHosting((_request, code) => async (fn) => await correct(code, fn))
    expect(await createInstallRunner({ ...made.deps, nodes: recorded }).install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    expect(recorded.specs.map((spec) => [spec.principal, spec.kind])).toEqual([[testPrincipal(ORIGIN, 'a'), 'install-check'], [testPrincipal(ORIGIN, 'b'), 'install-check']])
    expect(recorded.ended).toEqual([testPrincipal(ORIGIN, 'a'), testPrincipal(ORIGIN, 'a'), testPrincipal(ORIGIN, 'b'), testPrincipal(ORIGIN, 'b')])
    expect(recorded.ended).not.toContain(principalOf('a'))
    expect(recorded.ended).not.toContain(principalOf('b'))
  })

  it('runs the check under the test principal alone: the site\'s own copy stays running and is never closed, only the test\'s own storage is cleared, and the first install is written', async () => {
    const made = rig({ site: { integrations: [node('a')], files } })
    const { pool, forks, cleared, clearedKinds } = setup()
    const copy = principalOf('a')
    const tested = testPrincipal(ORIGIN, 'a') ?? ''
    // The site's own copy of the integration is running under the principal the integration would have.
    await pool.acquire(copy, () => hostSpecOf('a', { principal: copy, origin: ORIGIN, kind: 'on-the-fly' }))
    const events: string[] = []
    const liveDuring: string[][] = []
    const channel = {
      call: async (call) => { liveDuring.push([...pool.live()].sort()); return await correct(call.code, call.fn) },
      receive: () => {}, close: () => {}, forget: () => true, provided: () => [], leftOut: async () => new Set<string>()
    } as IntegrationChannel
    const hub: Pick<ChannelHub, 'channelFor' | 'expecting'> = {
      expecting: (who) => { events.push(`expecting ${who}`); return () => { events.push(`withdraw`) } },
      channelFor: async (who) => { events.push(`channel ${who}`); return channel }
    }
    const nodes = createNodeHosting({
      host: () => ({ startUnderTest: async (spec) => await pool.acquire(spec.principal, () => spec), end: async (who) => { events.push(`end ${who}`); await pool.end(who) } }),
      hub: () => hub,
      storage: () => ({}) as unknown as LoaderStorage,
      registry: made.registry.view,
      now: () => 1_000
    })
    const result = await createInstallRunner({ ...made.deps, nodes }).install({ hintedUrl: ORIGIN })
    expect(result).toMatchObject({ outcome: 'installed' })
    // The test's networks are expected, its session is cleared before its host starts, its channel is read and its host is ended, under the test principal alone.
    expect(events).toEqual([`expecting ${tested}`, `end ${tested}`, `channel ${tested}`, `end ${tested}`, 'withdraw'])
    // Only the test's own storage is cleared, before the host starts and when it ends: not the installed integration's partition (`#a`), nor the copy's.
    expect(cleared).toEqual([`${ORIGIN}#a${TEST_HOST_MARK}`, `${ORIGIN}#a${TEST_HOST_MARK}`])
    expect(clearedKinds).toEqual(['install-check', 'install-check'])
    // The copy runs beside the test's host while the vectors run, and is never closed.
    expect(liveDuring.length).toBeGreaterThan(0)
    for (const live of liveDuring) expect(live).toEqual([copy, tested].sort())
    expect(forks.hosts).toHaveLength(2)
    expect(forks.hosts[0]?.closes.count).toBe(0)
    expect(forks.hosts[1]?.closes.count).toBe(1)
    expect(pool.live()).toEqual([copy])
    expect(made.integrations.grants.get(copy)?.conformance).toEqual({ passed: 5, answered: 0, ran: 5, skipped: 4, failed: [], at: 1234 })
  })
})
