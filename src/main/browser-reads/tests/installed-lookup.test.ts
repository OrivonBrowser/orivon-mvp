import { describe, expect, it } from 'vitest'
import type { InstalledPackage } from '../../../contracts/index.js'
import { INSTALLED_TTL_MS, createInstalledLookup } from '../installed-lookup.js'
import type { RegistryChanges } from '../installed-lookup.js'

const entry = (name: string): InstalledPackage => ({ package: name, name, types: ['network-node'], members: 1, builtIn: true })

/** A registry whose `change()` calls every listener, as `IntegrationsService.onChange` does. */
function registry (): { readonly changes: RegistryChanges, readonly change: () => void, readonly listeners: () => number } {
  const held = new Set<() => void>()
  return {
    changes: (listener) => { held.add(listener); return () => { held.delete(listener) } },
    change: () => { for (const listener of [...held]) listener() },
    listeners: () => held.size
  }
}

function rig (over: { privateSession?: boolean, changes?: () => RegistryChanges | undefined } = {}) {
  const live = registry()
  const clock = { at: 1_000 }
  const reads: string[][] = []
  let names = ['orivon.ipfs']
  const lookup = createInstalledLookup({
    privateSession: over.privateSession ?? false,
    changes: over.changes ?? (() => live.changes),
    now: () => clock.at,
    build: async () => { reads.push(names); return names.map(entry) }
  })
  return { lookup, live, clock, reads, set: (next: string[]) => { names = next } }
}

describe('the installed list a page reads', () => {
  it('is built once and answered from the kept list while nothing changed', async () => {
    const { lookup, reads } = rig()
    const first = await lookup()
    expect(await lookup()).toBe(first)
    expect(await lookup()).toBe(first)
    expect(reads).toHaveLength(1)
  })

  it('builds once for calls that arrive together', async () => {
    const { lookup, reads } = rig()
    const [a, b, c] = await Promise.all([lookup(), lookup(), lookup()])
    expect(a).toBe(b)
    expect(b).toBe(c)
    expect(reads).toHaveLength(1)
  })

  it('is built again after the registry announces a change, and holds what changed', async () => {
    const { lookup, live, reads, set } = rig()
    await lookup()
    set(['orivon.ipfs', 'com.example.prices'])
    live.change()
    expect((await lookup()).map((each) => each.package)).toEqual(['orivon.ipfs', 'com.example.prices'])
    expect(reads).toHaveLength(2)
  })

  it('is built again once the ceiling has passed with no change announced, and not before', async () => {
    const { lookup, clock, reads } = rig()
    await lookup()
    clock.at += INSTALLED_TTL_MS - 1
    await lookup()
    expect(reads).toHaveLength(1)
    clock.at += 1
    await lookup()
    expect(reads).toHaveLength(2)
  })

  it('does not keep a change that arrives while it is being built', async () => {
    const live = registry()
    let release: (() => void) | undefined
    let builds = 0
    const lookup = createInstalledLookup({
      privateSession: false,
      changes: () => live.changes,
      build: async () => {
        builds += 1
        if (builds === 1) await new Promise<void>((resolve) => { release = resolve })
        return [entry(`build-${builds}`)]
      }
    })
    const first = lookup()
    await Promise.resolve()
    live.change()
    release?.()
    await first
    expect((await lookup()).map((each) => each.package)).toEqual(['build-2'])
  })

  it('does not keep a build that failed', async () => {
    const live = registry()
    let builds = 0
    const lookup = createInstalledLookup({
      privateSession: false,
      changes: () => live.changes,
      build: async () => { builds += 1; if (builds === 1) throw new Error('unreadable'); return [entry('ok')] }
    })
    await expect(lookup()).rejects.toThrow('unreadable')
    expect((await lookup()).map((each) => each.package)).toEqual(['ok'])
  })

  it('listens to the registry once, also when the registry started after the first call', async () => {
    let started: RegistryChanges | undefined
    const live = registry()
    const lookup = createInstalledLookup({ privateSession: false, changes: () => started, build: async () => [entry('x')] })
    await lookup()
    expect(live.listeners()).toBe(0)
    started = live.changes
    await lookup()
    await lookup()
    expect(live.listeners()).toBe(1)
  })
})

describe('the installed list in a private window', () => {
  it('rejects unavailable and builds nothing, whatever the registry holds', async () => {
    const { lookup, reads, live } = rig({ privateSession: true })
    const refused = await lookup().then(() => undefined, (error: unknown) => error)
    expect(refused).toMatchObject({ name: 'OrivonError', code: 'unavailable' })
    expect(reads).toHaveLength(0)
    expect(live.listeners()).toBe(0)
  })
})
