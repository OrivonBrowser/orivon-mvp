// A name under a namespace whose resolver packet the build lists, read through the pieces the install subsystem joins: the record of the packets, the list of closed namespaces and the name router.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { engineRowOf } from '../../../integrations/engine-order.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import type { InstallRunner } from '../../integrations/install-runner.js'
import { createPreinstaller } from '../../preinstalled/run.js'
import type { Preinstaller } from '../../preinstalled/run.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { NameRouter } from '../../../protocols/name-router.js'
import { createRig, standardDeclaration, tradeFile } from '../../integrations/tests/install-rig.js'
import type { Rig } from '../../integrations/tests/install-rig.js'
import { installed, resolverDeclaration, seeded } from '../../integrations/tests/support.js'
import { resolverPacketsOf } from '../../preinstalled/pending.js'
import { MAX_CUT_SHORT, MAX_PREINSTALL_TRIES, createPreinstallRecord } from '../../preinstalled/record.js'
import { listedFrom } from '../../preinstalled/tests/site-fixture.js'
import { followNameRouter } from '../../verifier/name-router-feed.js'
import type { NameRouterSource } from '../../verifier/name-router-feed.js'
import { createPendingResolvers } from '../../verifier/pending-resolvers.js'

const ORIGIN = 'https://app.example.com'
const rigs: Rig[] = []
const dirs: string[] = []
afterEach(() => {
  for (const made of rigs.splice(0)) made.dispose()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const profile = (): string => { const dir = mkdtempSync(join(tmpdir(), 'orivon-closure-')); dirs.push(dir); return dir }
const recordOf = (userData: string) => createPreinstallRecord({ userData, log: () => {} })

async function packetFor (namespaces: readonly string[]) {
  const made = createRig({ site: { integrations: [resolverDeclaration('names', namespaces), standardDeclaration()], files: { 'trade.json': tradeFile() } } })
  rigs.push(made)
  return await listedFrom(made, ['names', 'trade'])
}

function registry (entries: readonly IntegrationEntry[]): NameRouterSource & { set: (next: readonly IntegrationEntry[]) => void } {
  let current = entries
  const listeners = new Set<() => void>()
  return {
    entries: () => current,
    revocationOf: () => undefined,
    grants: { stopped: () => new Set() },
    onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    set: (next) => { current = next; for (const listener of [...listeners]) listener() }
  }
}

/** The router as the install subsystem feeds it at a start: the registry, and the closed namespaces the record of `userData` gives for the packet. */
async function routerFor (userData: string, entries: readonly IntegrationEntry[], privateSession = false) {
  const feed = registry(entries)
  const pending = createPendingResolvers()
  const packets = resolverPacketsOf([await packetFor(['.eth'])], userData, privateSession)
  pending.set(await packets.pending())
  const router = new NameRouter()
  followNameRouter(feed, router, () => {}, undefined, pending)
  return { feed, router, packets, pending }
}

/** What a host's lookup asks of the router: the path, then the rows asked once the answer is an address. */
function lookup (router: NameRouter, host: string): { path: string, asked: readonly string[] } {
  const path = router.pathOf(host)
  router.record(host, path === 'engine' ? 'engine' : 'address', undefined)
  return { path, asked: router.answeredBy(host, undefined) }
}

describe('a name under the namespace of a resolver packet the build lists', () => {
  it('never reaches the engine row once the packet is given up, in a profile that has run for any number of starts', async () => {
    const userData = profile()
    for (let tries = 0; tries < MAX_PREINSTALL_TRIES; tries++) {
      recordOf(userData).start(ORIGIN)
      recordOf(userData).finish(ORIGIN, 'refused-error', true)
    }
    expect(recordOf(userData).mayTry(ORIGIN), 'the packet is given up').toBe(false)
    const { router } = await routerFor(userData, seeded(engineRowOf('*')))
    for (const host of ['shop.eth', 'a.b.eth', 'SHOP.ETH']) expect(lookup(router, host), host).toEqual({ path: 'integration', asked: [] })
    expect(lookup(router, 'shop.example.com').path, 'every other name keeps its path').toBe('engine')
  })

  it('never reaches the engine row once its starts were cut short too often, and a quit never gives it up', async () => {
    const cut = profile()
    for (let start = 0; start < MAX_CUT_SHORT; start++) recordOf(cut).start(ORIGIN)
    expect(recordOf(cut).mayTry(ORIGIN)).toBe(false)
    expect(lookup((await routerFor(cut, seeded(engineRowOf('*')))).router, 'shop.eth')).toEqual({ path: 'integration', asked: [] })
    const quit = profile()
    for (let end = 0; end < MAX_CUT_SHORT * 2; end++) {
      recordOf(quit).start(ORIGIN)
      recordOf(quit).release(ORIGIN)
    }
    const { router, packets } = await routerFor(quit, seeded(engineRowOf('*')))
    expect(recordOf(quit).mayTry(ORIGIN), 'five quits did not give it up').toBe(true)
    expect(await packets.givenUp()).toEqual([])
    expect(lookup(router, 'shop.eth').path, 'still closed while it is not added').toBe('integration')
  })

  it('is asked of the engine row once the person removed the packet the browser added', async () => {
    const userData = profile()
    recordOf(userData).start(ORIGIN)
    recordOf(userData).finish(ORIGIN, 'installed', true)
    const names = installed(resolverDeclaration('names', ['.eth']), '.eth')
    const { feed, router, pending } = await routerFor(userData, seeded(engineRowOf('*'), engineRowOf('.eth'), names))
    expect(pending.list(), 'an added packet closes nothing').toEqual([])
    expect(lookup(router, 'shop.eth').path).toBe('integration')
    feed.set(seeded(engineRowOf('*')))
    expect(lookup(router, 'shop.eth').path, 'removed: the engine row of `*` answers').toBe('engine')
  })

  it('is asked of the engine row where the person put it above the resolver', async () => {
    const userData = profile()
    recordOf(userData).start(ORIGIN)
    recordOf(userData).finish(ORIGIN, 'installed', true)
    const names = installed(resolverDeclaration('names', ['.eth']), '.eth')
    const entries = seeded(engineRowOf('*'), engineRowOf('.eth'), names)
    const { feed, router } = await routerFor(userData, entries)
    expect(lookup(router, 'shop.eth').path).toBe('integration')
    feed.set(entries.map((entry) => entry.key === '.eth' ? { ...entry, order: entry.id === 'builtin:chromium-eth' ? -1 : entry.order } : entry))
    expect(lookup(router, 'shop.eth').path).toBe('engine')
  })

  it('never reaches the engine row in a private session, whether the packet is installing, was refused, was given up or is installed and removed', async () => {
    for (const outcome of ['installing', 'refused', 'given up', 'installed'] as const) {
      const userData = profile()
      if (outcome === 'installing') recordOf(userData).start(ORIGIN)
      if (outcome === 'refused') { recordOf(userData).start(ORIGIN); recordOf(userData).finish(ORIGIN, 'refused-error', true) }
      if (outcome === 'given up') recordOf(userData).giveUp(ORIGIN, 'refused-error')
      if (outcome === 'installed') { recordOf(userData).start(ORIGIN); recordOf(userData).finish(ORIGIN, 'installed', true) }
      const { router } = await routerFor(userData, seeded(engineRowOf('*')), true)
      for (const host of ['shop.eth', 'a.b.eth']) expect(lookup(router, host), `${outcome}: ${host}`).toEqual({ path: 'integration', asked: [] })
      expect(lookup(router, 'shop.example.com').path, 'every other name keeps its path').toBe('engine')
    }
  })

  it('is answered as the registry says in a private session when the profile holds the resolver', async () => {
    const names = installed(resolverDeclaration('names', ['.eth']), '.eth')
    const { router } = await routerFor(profile(), seeded(engineRowOf('*'), engineRowOf('.eth'), names), true)
    expect(lookup(router, 'shop.eth').path).toBe('integration')
    expect(lookup(router, 'shop.eth').asked).toHaveLength(1)
  })

  it('is reported as tried again exactly when the next start does try it again', async () => {
    const userData = profile()
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return 'id' })
    try {
      const listed = await packetFor(['.eth'])
      const packets = resolverPacketsOf([listed], userData, false)
      let tries = 0
      const runner: InstallRunner = { install: async () => { tries += 1; return { outcome: 'refused', refusals: [{ code: 'module-hash', words: 'Not this file.' }] } } }
      const preinstaller = (): Preinstaller => createPreinstaller({ sites: [listed], record: recordOf(userData), privateSession: false, runnerFor: () => runner, log: () => {}, retriedAtStart: packets.retriedAtStart })
      for (let start = 0; start < MAX_PREINSTALL_TRIES; start++) await preinstaller().run()
      expect(tries).toBe(MAX_PREINSTALL_TRIES)
      expect(noted.at(-1)?.detail, 'the last try of the count').toContain('is tried again the next time the browser starts, counting from none')
      expect(await preinstaller().run(), 'with nothing reopened the count is spent').toEqual([])
      expect(await packets.reopen()).toEqual([ORIGIN])
      await preinstaller().run()
      expect(tries, 'the report was true: the next start tried it again').toBe(MAX_PREINSTALL_TRIES + 1)
    } finally {
      setProblemNoter(() => undefined)
    }
  })

  it('is tried again at the next start, and closed until the try adds it', async () => {
    const userData = profile()
    recordOf(userData).giveUp(ORIGIN, 'refused-error')
    const { packets, pending } = await routerFor(userData, seeded(engineRowOf('*')))
    expect(pending.list()).toEqual(['.eth'])
    expect(await packets.reopen()).toEqual([ORIGIN])
    expect(recordOf(userData).mayTry(ORIGIN)).toBe(true)
    pending.set(await packets.pending())
    expect(pending.list(), 'reopened is not added').toEqual(['.eth'])
  })
})
