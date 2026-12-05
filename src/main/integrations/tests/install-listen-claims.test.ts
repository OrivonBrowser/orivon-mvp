// The loopback ports an integration's page declares to listen on belong to the origin that declared them: an install refuses another origin's declaration of a range that overlaps one the registry holds, before
// the person is asked, and an origin's own declarations may share a range.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { add } from '../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { buildInstallPlan } from '../install-plan.js'
import { createInstallRunner } from '../install-runner.js'
import { applyUpdate } from '../update-apply.js'
import { installedOf, planUpdate } from '../update-plan.js'
import { shippedListensOf } from '../../preinstalled/listed.js'
import type { ListedSite } from '../../preinstalled/listed.js'
import { isPassingRefusal } from '../run-refusals.js'
import type { InstallRunResult } from '../install-runner.js'
import { installedListenClaims, listenClaimsOf, listenRefusalOf } from '../listen-claims.js'
import type { ShippedListens } from '../listen-claims.js'
import type { NodeHosting } from '../node-hosting.js'
import { ORIGIN, createRig } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { OTHER_ORIGIN, installed } from './support.js'

const READONLY = 'ETH_NET_0_1_READONLY'
const FILES = { 'node.html': '<!doctype html><title>node</title>' }
const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

const listening = (id: string, listen: { readonly local?: readonly string[], readonly network?: readonly string[] }, name = `Node ${id}`): Integration =>
  ({ type: 'network-node', id, name, codes: [READONLY], entry: 'node.html', capabilities: { net: { tcp: { listen } } } }) as unknown as Integration

/** What a correct node does with the vectors that can be tried without a network: refuse the address that is none, and a range that is too wide. */
const nodes: NodeHosting = {
  start: async () => ({
    ok: true,
    invokeFor: () => async (fn: string) => { throw Object.assign(new Error(fn), { code: fn === 'getLogs' ? 'limit' : 'invalid' }) },
    end: async () => undefined
  })
}

/** A site that offers `integrations`, with another origin's `holding` already installed. */
function install (integrations: readonly Integration[], holding: readonly Integration[] = [], shipped?: ShippedListens): { readonly made: Rig, readonly run: () => Promise<InstallRunResult> } {
  const made = createRig({ site: { integrations, files: FILES } })
  rigs.push(made)
  for (const declaration of holding) expect(made.integrations.change((rows) => add(rows, installed(declaration, READONLY, OTHER_ORIGIN))).ok).toBe(true)
  const runner = createInstallRunner({ ...made.deps, nodes, ...(shipped === undefined ? {} : { shippedListens: async () => shipped }) })
  return { made, run: async () => await runner.install({ hintedUrl: ORIGIN }) }
}

const refusalOf = (result: InstallRunResult): { readonly code: string, readonly words: string } | undefined => {
  const first = result.outcome === 'refused' ? result.refusals[0] : undefined
  return first === undefined ? undefined : { code: first.code, words: first.words }
}

describe('adding a page integration that declares a port to listen on', () => {
  it('refuses a range another origin\'s installed integration already declares, whole or in part, with words naming the first port both hold and nothing written', async () => {
    for (const [mine, theirs, words] of [
      [['1633'], ['1633'], 'Its listener on port 1633 is refused: another integration installed here holds that port.'],
      [['1630-1640'], ['1633'], 'Its listener on port 1633 is refused: another integration installed here holds that port.'],
      [['1633'], ['1630-1640'], 'Its listener on port 1633 is refused: another integration installed here holds that port.']
    ] as const) {
      const { made, run } = install([listening('a', { local: mine })], [listening('held', { local: theirs }, 'Held node')])
      const result = await run()
      expect(refusalOf(result), words).toEqual({ code: 'listen-declaration', words: `Node a was not added. ${words}` })
      expect(made.asked).toEqual([])
      expect(made.integrations.entries().filter((entry) => !entry.builtIn).map((entry) => entry.id)).toEqual([`${OTHER_ORIGIN}#held`])
    }
  })

  it('refuses a range the other origin listens on for the network as well as the one it listens on for this computer', async () => {
    const { made, run } = install([listening('a', { local: ['24000'] })], [listening('held', { network: ['24000'] }, 'Held node')])
    expect(refusalOf(await run())).toMatchObject({ code: 'listen-declaration' })
    expect(made.asked).toEqual([])
  })

  it('adds one whose range overlaps nobody\'s, and says nothing of the port next to another\'s', async () => {
    const { made, run } = install([listening('a', { local: ['1634'] })], [listening('held', { local: ['1633'] })])
    expect(await run()).toMatchObject({ outcome: 'installed', ids: [`${ORIGIN}#a`] })
    expect(made.integrations.entries().filter((entry) => !entry.builtIn).map((entry) => entry.id).sort()).toEqual([`${ORIGIN}#a`, `${OTHER_ORIGIN}#held`].sort())
  })
})

describe('the ranges the packets this build ships declare', () => {
  const SHIPPED_ORIGIN = 'https://shipped.example'
  const claim = (lo: number, hi: number): ShippedListens['claims'][number] => ({ lo, hi, origin: SHIPPED_ORIGIN, by: 'Shipped node' })

  it('refuse a third party\'s declaration of a range a shipped packet declares, before that packet is added', async () => {
    const shipped: ShippedListens = { origins: new Set([SHIPPED_ORIGIN]), claims: [claim(1633, 1633)] }
    const { made, run } = install([listening('a', { local: ['1630-1640'] })], [], shipped)
    expect(refusalOf(await run())).toEqual({ code: 'listen-declaration', words: 'Node a was not added. Its listener on port 1633 is refused: another integration installed here holds that port.' })
    expect(made.asked).toEqual([])
    expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
  })

  it('are never overlapped by a claim from outside the build when a shipped packet is added, though a third party installed first holds the range', async () => {
    const shipped: ShippedListens = { origins: new Set([ORIGIN]), claims: [] }
    const { made, run } = install([listening('a', { local: ['1633'] })], [listening('held', { local: ['1630-1640'] }, 'Held node')], shipped)
    expect(await run()).toMatchObject({ outcome: 'installed', ids: [`${ORIGIN}#a`] })
    expect(made.integrations.entries().filter((entry) => !entry.builtIn).map((entry) => entry.id).sort()).toEqual([`${ORIGIN}#a`, `${OTHER_ORIGIN}#held`].sort())
  })

  it('still refuse a shipped packet a range another packet of the build declares', async () => {
    const shipped: ShippedListens = { origins: new Set([ORIGIN, SHIPPED_ORIGIN]), claims: [claim(1633, 1633)] }
    const { run } = install([listening('a', { local: ['1633'] })], [], shipped)
    expect(refusalOf(await run())).toMatchObject({ code: 'listen-declaration' })
  })

  it('refuse a declaration that lists a range while they cannot be read, as one a later try may add, and add it at the next install once they can', async () => {
    let failing = true
    const made = createRig({ site: { integrations: [listening('a', { local: ['1633'] })], files: FILES } })
    rigs.push(made)
    const runner = createInstallRunner({ ...made.deps, nodes, shippedListens: async () => {
      if (failing) throw new Error('the packets cannot be read')
      return { origins: new Set<string>(), claims: [] }
    } })
    const refused = await runner.install({ hintedUrl: ORIGIN })
    expect(refusalOf(refused)?.code).toBe('listen-unread')
    expect(refusalOf(refused)?.words).toMatch(/^Node a was not added\. Orivon could not read the ports the integrations it carries declare to listen on/)
    expect(isPassingRefusal('listen-unread')).toBe(true)
    expect(made.asked).toEqual([])
    expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
    failing = false
    expect(await runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed', ids: [`${ORIGIN}#a`] })
  })

  describe('read through the packets themselves', () => {
    /** A packet the build lists, whose files cannot be read now, so the ranges it declares are not among the claims. */
    const unreadPacket = (address: string): ListedSite => ({ site: { address, folder: 'shipped', ids: ['node'], bundleHash: `sha256:${'a'.repeat(64)}`, publisher: { kind: 'fixed' } }, read: async () => { throw new Error('the files cannot be read') } })
    const installAgainst = (packets: readonly ListedSite[], integrations: readonly Integration[]): { readonly made: Rig, readonly run: () => Promise<InstallRunResult> } => {
      const made = createRig({ site: { integrations, files: FILES } })
      rigs.push(made)
      const runner = createInstallRunner({ ...made.deps, nodes, shippedListens: shippedListensOf(packets) })
      return { made, run: async () => await runner.install({ hintedUrl: ORIGIN }) }
    }

    it('refuse a third party\'s declaration of a range, as one a later try may add, while a packet of the build could not be read, since the range that packet declares is not known', async () => {
      const { made, run } = installAgainst([unreadPacket('shipped.orivon.eth')], [listening('a', { local: ['1630-1640'] })])
      const refused = await run()
      expect(refusalOf(refused)?.code).toBe('listen-unread')
      expect(made.asked).toEqual([])
      expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
    })

    it('say, in the refusal, that reinstalling Orivon repairs its files when trying again does not', async () => {
      const { run } = installAgainst([unreadPacket('shipped.orivon.eth')], [listening('a', { local: ['1630-1640'] })])
      expect(refusalOf(await run())?.words).toMatch(/Try again; if it fails again, reinstalling Orivon repairs its files\.$/)
    })

    it('pass an update of an origin that already holds every range it lists, and refuse one that lists a range it does not hold, while a packet of the build could not be read', async () => {
      const made = createRig({ site: { integrations: [listening('a', { local: ['1630-1640'] })], files: FILES } })
      rigs.push(made)
      const whole = { ...made.deps, nodes, skipRunnableGate: true, shippedListens: async (): Promise<ShippedListens> => ({ origins: new Set<string>(), claims: [] }) }
      expect(await createInstallRunner(whole).install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed', ids: [`${ORIGIN}#a`] })
      const hosts = { sleep: vi.fn(async () => {}), end: vi.fn(async () => {}) }
      const unread = { ...made.deps, nodes, skipRunnableGate: true, shippedListens: shippedListensOf([unreadPacket('shipped.orivon.eth')]), hosts, relaunch: vi.fn(async () => {}) }
      const planned = async (): Promise<Awaited<ReturnType<typeof planUpdate>>> => {
        const plan = await buildInstallPlan(unread, { hintedUrl: ORIGIN })
        if (!plan.ok) throw new Error(plan.refusal.words)
        return planUpdate(unread, installedOf(made.integrations.entries(), ORIGIN), plan.plan)
      }
      // The files change and the range does not: the origin holds it already.
      made.serve({ version: '1.0.1', files: { 'node.html': '<!doctype html><title>two</title>' } })
      expect(await applyUpdate(unread, await planned(), new Map(), ORIGIN)).toMatchObject({ ok: true })
      // A narrower range is held too.
      made.serve({ version: '1.0.2', integrations: [listening('a', { local: ['1633'] })] })
      expect(await applyUpdate(unread, await planned(), new Map(), ORIGIN)).toMatchObject({ ok: true })
      // A range beyond the ones the origin holds is not.
      made.serve({ version: '1.0.3', integrations: [listening('a', { local: ['1633', '1650'] })] })
      const refused = await applyUpdate(unread, await planned(), new Map(), ORIGIN)
      expect(refused).toMatchObject({ ok: false, refusal: { code: 'listen-unread' } })
      expect(!refused.ok && refused.refusal.words).toMatch(/^Node a was not updated, so nothing of this site was\. Orivon could not read the ports/)
    })

    it('refuse a new integration that lists a range its origin does not hold, though the origin holds another, while a packet of the build could not be read', async () => {
      const made = createRig({ site: { integrations: [listening('b', { local: ['1650'] })], files: FILES } })
      rigs.push(made)
      expect(made.integrations.change((rows) => add(rows, installed(listening('a', { local: ['1633'] }), READONLY, ORIGIN))).ok).toBe(true)
      const runner = createInstallRunner({ ...made.deps, nodes, shippedListens: shippedListensOf([unreadPacket('shipped.orivon.eth')]) })
      expect(refusalOf(await runner.install({ hintedUrl: ORIGIN }))).toMatchObject({ code: 'listen-unread' })
      expect(made.integrations.entries().filter((entry) => !entry.builtIn).map((entry) => entry.id)).toEqual([`${ORIGIN}#a`])
    })

    it('add a declaration from the origin of the packet that could not be read, and one that lists no range, since neither takes a range from a packet of the build', async () => {
      const own = installAgainst([unreadPacket(new URL(ORIGIN).host)], [listening('a', { local: ['1630-1640'] })])
      expect(await own.run()).toMatchObject({ outcome: 'installed', ids: [`${ORIGIN}#a`] })
      const quiet = installAgainst([unreadPacket('shipped.orivon.eth')], [{ type: 'network-node', id: 'quiet', name: 'Quiet node', codes: [READONLY], entry: 'node.html' } as unknown as Integration])
      expect(await quiet.run()).toMatchObject({ outcome: 'installed' })
    })
  })

  it('are read only when a declaration lists a range to listen on', async () => {
    let reads = 0
    const quiet = { type: 'network-node', id: 'quiet', name: 'Quiet node', codes: [READONLY], entry: 'node.html' } as unknown as Integration
    const made = createRig({ site: { integrations: [quiet], files: FILES } })
    rigs.push(made)
    const runner = createInstallRunner({ ...made.deps, nodes, shippedListens: async () => { reads++; return { origins: new Set<string>(), claims: [] } } })
    expect(await runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    expect(reads).toBe(0)
  })
})

describe('the ranges the registry holds', () => {
  const entryOf = (declaration: Integration, origin: string): IntegrationEntry => {
    const added = add([], installed(declaration, READONLY, origin))
    if (!added.ok) throw new Error(added.reason)
    return added.entries[0]!
  }

  it('are those of every declaration with a principal, the ones the browser ships among them, each once, and none for a pattern a listen grant cannot carry', () => {
    const held = entryOf(listening('held', { local: ['1633', '*', '80', 'nonsense'], network: ['24000-24010'] }, 'Held node'), OTHER_ORIGIN)
    const shipped: IntegrationEntry = { ...held, id: 'builtin:shipped', builtIn: true, principal: 'integration:https://shipped.example#node', declaration: listening('node', { local: ['9000'] }, 'Shipped node') }
    const { principal: _principal, declaration: _declaration, ...withoutBoth } = held
    const bare: IntegrationEntry = { ...withoutBoth, id: 'builtin:bare', builtIn: true }
    expect(installedListenClaims([held, held, shipped, bare])).toEqual([
      { lo: 1633, hi: 1633, origin: OTHER_ORIGIN, by: 'Held node' },
      { lo: 24_000, hi: 24_010, origin: OTHER_ORIGIN, by: 'Held node' },
      { lo: 9000, hi: 9000, origin: 'https://shipped.example', by: 'Shipped node' }
    ])
  })

  it('never refuse the origin that declared them, and an adjacent range is no overlap', () => {
    const claimed = listenClaimsOf(listening('held', { local: ['1633-1640'] }), OTHER_ORIGIN)
    expect(listenRefusalOf(listening('a', { local: ['1633'] }), OTHER_ORIGIN, claimed)).toBeUndefined()
    expect(listenRefusalOf(listening('a', { local: ['1641'] }), ORIGIN, claimed)).toBeUndefined()
    expect(listenRefusalOf(listening('a', { local: ['1632'] }), ORIGIN, claimed)).toBeUndefined()
    expect(listenRefusalOf(listening('a', { local: ['1640-1650'] }), ORIGIN, claimed)).toMatchObject({ code: 'listen-declaration' })
  })
})
