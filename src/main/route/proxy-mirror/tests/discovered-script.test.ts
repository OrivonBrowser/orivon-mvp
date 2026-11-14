import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDiscoveredScript, CANDIDATE_MS, DISCOVER_EVERY_MS, DISCOVER_RECHECK_MS, SEARCH_BUDGET_MS } from '../discovered-script.js'
import type { DiscoveredScript } from '../discovered-script.js'
import { routing } from './name-script.test-helpers.js'

const FIRST = 'http://wpad.corp.test/wpad.dat'
const SECOND = 'http://wpad.test/wpad.dat'
const SCRIPT = 'function FindProxyForURL (url, host) { return "PROXY proxy.corp.test:8080" }'
const OTHER = 'function FindProxyForURL (url, host) { return "PROXY other.corp.test:8080" }'

interface World {
  candidates: string[]
  /** What each address answers; a value of undefined is a fetch that fails, and an address not listed too. */
  served: Map<string, string | undefined>
  /** Addresses whose fetch never answers. */
  hanging: Set<string>
  fetched: string[]
  discovered: number
  lines: string[]
  failDiscover: boolean
}

function setup (): { script: DiscoveredScript, world: World } {
  const world: World = { candidates: [FIRST, SECOND], served: new Map([[FIRST, SCRIPT]]), hanging: new Set(), fetched: [], discovered: 0, lines: [], failDiscover: false }
  const script = createDiscoveredScript({
    discover: async () => {
      world.discovered += 1
      if (world.failDiscover) throw new Error('cannot read')
      return world.candidates
    },
    fetchScript: async (url) => {
      world.fetched.push(url)
      if (world.hanging.has(url)) return await new Promise<string>(() => {})
      const text = world.served.get(url)
      if (text === undefined) throw new Error('not found')
      return text
    },
    log: (line) => { world.lines.push(line) }
  })
  return { script, world }
}

/** The text of the script held, which is what a composed script is made from. */
const textOf = (script: DiscoveredScript): string | undefined => {
  const base = script.base()
  return base?.kind === 'script' ? base.text : undefined
}

const follow = async (script: DiscoveredScript, moved = false, kind: Parameters<DiscoveredScript['follow']>[0] = 'detect', probe: Parameters<DiscoveredScript['follow']>[1] = 'not-direct'): Promise<boolean> =>
  await script.follow(kind, probe, moved, routing())

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('the script a search finds', () => {
  it('is the first address in the order given that loads, and no address after it is asked', async () => {
    const { script, world } = setup()
    expect(await follow(script)).toBe(true)
    expect(textOf(script)).toBe(SCRIPT)
    expect(world.fetched).toEqual([FIRST])
  })

  it('is the next address when the first fails, is not a script, or never answers', async () => {
    const { script, world } = setup()
    world.served = new Map([[FIRST, '<html>Not found</html>'], [SECOND, SCRIPT]])
    expect(await follow(script)).toBe(true)
    expect(textOf(script)).toBe(SCRIPT)
    expect(world.fetched).toEqual([FIRST, SECOND])

    const failing = setup()
    failing.world.served = new Map([[SECOND, OTHER]])
    expect(await follow(failing.script)).toBe(true)
    expect(textOf(failing.script)).toBe(OTHER)

    const hanging = setup()
    hanging.world.hanging.add(FIRST)
    hanging.world.served = new Map([[SECOND, SCRIPT]])
    const pending = follow(hanging.script)
    await vi.advanceTimersByTimeAsync(CANDIDATE_MS)
    expect(await pending).toBe(true)
    expect(textOf(hanging.script)).toBe(SCRIPT)
    expect(hanging.world.fetched).toEqual([FIRST, SECOND])
  })

  it('is none where nothing loads, nothing is named, or the computer cannot be read', async () => {
    const none = setup()
    none.world.served = new Map()
    expect(await follow(none.script)).toBe(false)
    expect(textOf(none.script)).toBeUndefined()
    const bare = setup()
    bare.world.candidates = []
    expect(await follow(bare.script)).toBe(false)
    expect(bare.world.fetched).toEqual([])
    const unreadable = setup()
    unreadable.world.failDiscover = true
    expect(await follow(unreadable.script)).toBe(false)
    expect(unreadable.world.fetched).toEqual([])
  })

  it('is asked of no more addresses once a search has taken as long as it may', async () => {
    const { script, world } = setup()
    world.candidates = ['http://wpad.a.test/wpad.dat', 'http://wpad.b.test/wpad.dat', 'http://wpad.c.test/wpad.dat', 'http://wpad.d.test/wpad.dat', 'http://wpad.e.test/wpad.dat']
    for (const address of world.candidates) world.hanging.add(address)
    const pending = follow(script)
    await vi.advanceTimersByTimeAsync(SEARCH_BUDGET_MS + CANDIDATE_MS)
    expect(await pending).toBe(false)
    expect(world.fetched.length).toBe(Math.ceil(SEARCH_BUDGET_MS / CANDIDATE_MS))
  })

  it('is never fetched from an address that is not http, carries a credential or names a host the router sends elsewhere than to the computer', async () => {
    const { script, world } = setup()
    world.candidates = ['https://wpad.corp.test/wpad.dat', 'http://user:secret@wpad.corp.test/wpad.dat', 'ftp://wpad.corp.test/wpad.dat', 'not an address', 'http://wpad.corp.eth/wpad.dat', 'http://wpad.corp.eth./wpad.dat', 'http://ok.test/wpad.dat']
    world.served = new Map([['http://ok.test/wpad.dat', SCRIPT], ['http://wpad.corp.eth/wpad.dat', SCRIPT]])
    expect(await follow(script)).toBe(true)
    expect(world.fetched).toEqual(['http://ok.test/wpad.dat'])
  })

  it('is looked for under the routing of the moment: where every ordinary name goes to the front, no address is one the computer is asked about', async () => {
    const { script, world } = setup()
    expect(await script.follow('detect', 'not-direct', false, { ...routing(), other: 'integration' })).toBe(false)
    expect(world.fetched).toEqual([])
  })

  it('is not looked for before the router has a name front', async () => {
    const { script, world } = setup()
    expect(await script.follow('detect', 'not-direct', false, undefined)).toBe(false)
    expect(world.discovered).toBe(0)
  })
})

describe('when a search is made', () => {
  it('is only where the settings say to look and Chromium found something other than DIRECT', async () => {
    const { script, world } = setup()
    for (const probe of ['direct', 'unsure'] as const) expect(await follow(script, true, 'detect', probe)).toBe(false)
    for (const kind of ['none', 'manual', 'script', 'unsupported'] as const) expect(await follow(script, true, kind, 'not-direct')).toBe(false)
    expect(world.discovered).toBe(0)
    expect(await follow(script)).toBe(true)
    expect(world.discovered).toBe(1)
  })

  it('is not made again within half an hour, unless the network moved and the last search is not new', async () => {
    const { script, world } = setup()
    await follow(script)
    await follow(script)
    await follow(script, true)
    expect(world.discovered).toBe(1)
    await vi.advanceTimersByTimeAsync(DISCOVER_RECHECK_MS)
    await follow(script)
    expect(world.discovered).toBe(1)
    await follow(script, true)
    expect(world.discovered).toBe(2)
    await vi.advanceTimersByTimeAsync(DISCOVER_EVERY_MS - 1)
    await follow(script)
    expect(world.discovered).toBe(2)
    await vi.advanceTimersByTimeAsync(1)
    await follow(script)
    expect(world.discovered).toBe(3)
  })

  it('is made again within half an hour only on a move, when nothing was found and nothing is held', async () => {
    const { script, world } = setup()
    world.served = new Map()
    await follow(script)
    await vi.advanceTimersByTimeAsync(DISCOVER_RECHECK_MS)
    await follow(script)
    expect(world.discovered).toBe(1)
    expect(await follow(script, true)).toBe(false)
    expect(world.discovered).toBe(2)
  })

  it('is made soon again when the script held was not found at the last search, three times at most', async () => {
    const { script, world } = setup()
    await follow(script)
    world.served = new Map()
    await vi.advanceTimersByTimeAsync(DISCOVER_EVERY_MS)
    await follow(script)
    expect(textOf(script)).toBe(SCRIPT)
    for (let round = 0; round < 2; round += 1) {
      await vi.advanceTimersByTimeAsync(DISCOVER_RECHECK_MS)
      await follow(script)
    }
    expect(world.discovered).toBe(4)
    expect(textOf(script)).toBeUndefined()
    await vi.advanceTimersByTimeAsync(DISCOVER_RECHECK_MS)
    await follow(script)
    expect(world.discovered).toBe(4)
  })
})

describe('what the search says changed', () => {
  it('is that a script was found, another one, or that the one held is gone', async () => {
    const { script, world } = setup()
    expect(await follow(script)).toBe(true)
    await vi.advanceTimersByTimeAsync(DISCOVER_EVERY_MS)
    expect(await follow(script)).toBe(false)
    world.served = new Map([[FIRST, OTHER]])
    await vi.advanceTimersByTimeAsync(DISCOVER_EVERY_MS)
    expect(await follow(script)).toBe(true)
    expect(textOf(script)).toBe(OTHER)
    world.served = new Map()
    await vi.advanceTimersByTimeAsync(DISCOVER_RECHECK_MS)
    expect(await follow(script, true)).toBe(true)
    expect(textOf(script)).toBeUndefined()
  })

  it('is kept while the settings read as detection and Chromium finds nothing, and dropped when the settings stop looking for a script', async () => {
    const { script } = setup()
    await follow(script)
    expect(await follow(script, false, 'detect', 'direct')).toBe(false)
    expect(textOf(script)).toBe(SCRIPT)
    expect(await follow(script, false, 'unreadable', 'unsure')).toBe(false)
    expect(textOf(script)).toBe(SCRIPT)
    expect(await follow(script, false, 'none', 'unsure')).toBe(true)
    expect(textOf(script)).toBeUndefined()
    expect(await follow(script, false, 'none', 'unsure')).toBe(false)
  })
})

describe('what the search logs', () => {
  it('is one line when it finds a script and one when it finds none, each only when the outcome changes, and never an address or a name', async () => {
    const { script, world } = setup()
    await follow(script)
    await vi.advanceTimersByTimeAsync(DISCOVER_EVERY_MS)
    await follow(script)
    expect(world.lines).toEqual(['[route] proxy script search: found a script'])
    world.served = new Map()
    await vi.advanceTimersByTimeAsync(DISCOVER_EVERY_MS)
    await follow(script, true)
    await vi.advanceTimersByTimeAsync(DISCOVER_EVERY_MS)
    await follow(script, true)
    expect(world.lines).toEqual(['[route] proxy script search: found a script', '[route] proxy script search: found none'])
    expect(world.lines.join('\n')).not.toMatch(/corp|wpad|http/)
  })
})

describe('without a search to run', () => {
  it('finds nothing and changes nothing when the mirror has no source of addresses or no fetch', async () => {
    const { fetchScript } = { fetchScript: async () => SCRIPT }
    const withoutSource = createDiscoveredScript({ fetchScript })
    expect(await withoutSource.follow('detect', 'not-direct', true, routing())).toBe(false)
    expect(withoutSource.base()).toBeUndefined()
    const withoutFetch = createDiscoveredScript({ discover: async () => [FIRST] })
    expect(await withoutFetch.follow('detect', 'not-direct', true, routing())).toBe(false)
    expect(withoutFetch.base()).toBeUndefined()
  })
})
