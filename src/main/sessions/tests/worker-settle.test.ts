import { afterEach, describe, expect, it } from 'vitest'
import { beginSettling, forgetSettling, isUnsettled, nextTick, resetSettlingForTests, retryDelayMs, settleAttempts, settledOrigin, settleServedOrigin, workerAnswersTrusted } from '../worker-settle.js'
import type { SettleDeps } from '../worker-settle.js'

// The order in which a served origin's workers become the app's: the host is told, the website's pages load again, the
// workers and caches they could have written go, and only then does a worker-answered document count.

const ORIGIN = 'https://kept.eth'
interface FakePage { readonly name: string, shell?: boolean, entering?: boolean, /** The tick the page's document committed at (`nextTick`), when a test cares. */ readonly committedAt?: number }

function harness (pages: readonly FakePage[], over: Partial<SettleDeps<FakePage>> = {}): { deps: SettleDeps<FakePage>, events: string[] } {
  const events: string[] = []
  const deps: SettleDeps<FakePage> = {
    hostKnows: async () => { events.push('host-knows') },
    pagesOf: () => pages,
    isOwnDocument: (page) => page.shell === true,
    isEntering: (page) => page.entering === true,
    committedAt: (page) => page.committedAt,
    reload: async (page) => { events.push(`reload:${page.name}`) },
    renew: async (page) => { events.push(`renew:${page.name}`) },
    becameOwn: async (page) => { events.push(`own:${page.name}`) },
    clear: async () => { events.push('clear') },
    limits: { hostMs: 40, pageMs: 40, enteringMs: 40, clearMs: 40 },
    log: () => {},
    ...over
  }
  return { deps, events }
}

afterEach(() => { resetSettlingForTests() })

describe('settling a served origin', () => {
  it('tells the host first, then loads the website pages again, then clears, and only then trusts a worker\'s answer', async () => {
    beginSettling(ORIGIN)
    const committedBefore = nextTick()
    const { deps, events } = harness([{ name: 'a' }, { name: 'b' }, { name: 'sent-in', entering: true }, { name: 'app', shell: true }])
    expect(workerAnswersTrusted(ORIGIN, nextTick())).toBe(false)
    expect(await settleServedOrigin(ORIGIN, deps)).toBe(true)
    expect(events[0]).toBe('host-knows')
    expect(events.slice(1, 4).sort()).toEqual(['own:sent-in', 'reload:a', 'reload:b'])
    expect(events[4]).toBe('clear')
    expect(events).toHaveLength(5)
    expect(workerAnswersTrusted(ORIGIN, committedBefore)).toBe(false)
    expect(workerAnswersTrusted(ORIGIN, nextTick())).toBe(true)
  })

  it('looks at the pages once more after every page has loaded again and before it clears, and stays unsettled when that look does not end', async () => {
    beginSettling(ORIGIN)
    const { deps, events } = harness([{ name: 'a' }, { name: 'b' }], { afterLoads: async (origin) => { events.push(`after-loads:${origin}`) } })
    expect(await settleServedOrigin(ORIGIN, deps)).toBe(true)
    expect(events.slice(1, 3).sort()).toEqual(['reload:a', 'reload:b'])
    expect(events.slice(3)).toEqual([`after-loads:${ORIGIN}`, 'clear'])
    resetSettlingForTests()
    beginSettling(ORIGIN)
    const stuck = harness([{ name: 'a' }], { afterLoads: async () => await new Promise<void>(() => {}) })
    expect(await settleServedOrigin(ORIGIN, stuck.deps)).toBe(false)
    expect(stuck.events).not.toContain('clear')
    expect(isUnsettled(ORIGIN)).toBe(true)
  })

  it('ends every page it is about to load in one call, before the first load starts, and never a page it leaves alone', async () => {
    beginSettling(ORIGIN, true)
    const { deps, events } = harness([{ name: 'earlier', committedAt: 0 }, { name: 'website' }, { name: 'sent-in', entering: true }, { name: 'app', shell: true }], {
      endPages: (pages) => { events.push(`end:${pages.map((page) => page.name).sort().join(',')}`) }
    })
    expect(await settleServedOrigin(ORIGIN, deps)).toBe(true)
    expect(events.slice(0, 2)).toEqual(['host-knows', 'end:earlier,sent-in,website'])
    expect(events.filter((event) => event.startsWith('end:'))).toHaveLength(1)
    expect(events.slice(2, 5).sort()).toEqual(['own:sent-in', 'reload:website', 'renew:earlier'])
    expect(events.at(-1)).toBe('clear')
  })

  it('ends no page of an attempt that ran out waiting for the host, since it loaded none', async () => {
    beginSettling(ORIGIN, true)
    const { deps, events } = harness([{ name: 'a', committedAt: 0 }], { hostKnows: async () => await new Promise<void>(() => {}), endPages: () => { events.push('end') } })
    expect(await settleServedOrigin(ORIGIN, deps)).toBe(false)
    expect(events).not.toContain('end')
  })

  it('clears nothing, and trusts what committed while it ran, when no website page was open', async () => {
    beginSettling(ORIGIN)
    const during = nextTick()
    const { deps, events } = harness([{ name: 'app', shell: true }])
    expect(await settleServedOrigin(ORIGIN, deps)).toBe(true)
    expect(events).toEqual(['host-knows'])
    expect(workerAnswersTrusted(ORIGIN, during)).toBe(true)
  })

  it('clears what a website page wrote though the page is gone or has become the app\'s by the time the host has been heard', async () => {
    beginSettling(ORIGIN)
    let pages: readonly FakePage[] = [{ name: 'sent-in', entering: true }, { name: 'closed' }]
    const { deps, events } = harness([], { pagesOf: () => pages, hostKnows: async () => { events.push('host-knows'); pages = [{ name: 'sent-in', shell: true }] } })
    expect(await settleServedOrigin(ORIGIN, deps)).toBe(true)
    expect(events).toEqual(['host-knows', 'clear'])
    expect(workerAnswersTrusted(ORIGIN, nextTick())).toBe(true)
  })

  it('remembers a website page across attempts: the attempt that settles clears for a page an earlier one saw', async () => {
    beginSettling(ORIGIN)
    let pages: readonly FakePage[] = [{ name: 'gap' }]
    let told = false
    const { deps, events } = harness([], { pagesOf: () => pages, hostKnows: async () => { if (!told) await new Promise(() => {}) } })
    expect(await settleServedOrigin(ORIGIN, deps)).toBe(false)
    pages = []
    told = true
    expect(await settleServedOrigin(ORIGIN, deps)).toBe(true)
    expect(events).toEqual(['clear'])
  })

  it('does not load a page the shell answered again, and counts only the others as the website\'s', async () => {
    beginSettling(ORIGIN)
    const { deps, events } = harness([{ name: 'app', shell: true }, { name: 'gap' }])
    await settleServedOrigin(ORIGIN, deps)
    expect(events).toEqual(['host-knows', 'reload:gap', 'clear'])
  })

  it('leaves the origin untrusted when the host does not say it was told, and settles once a later attempt hears it', async () => {
    beginSettling(ORIGIN)
    let told = false
    const { deps, events } = harness([{ name: 'gap' }], { hostKnows: async () => { if (!told) await new Promise(() => {}) } })
    expect(await settleServedOrigin(ORIGIN, deps)).toBe(false)
    expect(events).toEqual([])
    expect(workerAnswersTrusted(ORIGIN, nextTick())).toBe(false)
    expect(await settledOrigin(ORIGIN, 1)).toBe(false)
    expect(settleAttempts(ORIGIN)).toBe(1)
    told = true
    expect(await settleServedOrigin(ORIGIN, deps)).toBe(true)
    expect(events).toEqual(['reload:gap', 'clear'])
    expect(workerAnswersTrusted(ORIGIN, nextTick())).toBe(true)
  })

  it.each([
    ['a page that does not load again', { reload: async () => await new Promise<void>(() => {}) }],
    ['a page being sent in that never shows the shell\'s document', { becameOwn: async () => await new Promise<void>(() => {}) }],
    ['a removal that does not end', { clear: async () => await new Promise<void>(() => {}) }],
    ['a removal that fails', { clear: async () => { throw new Error('storage busy') } }]
  ] as const)('stays untrusted for %s', async (_what, over) => {
    beginSettling(ORIGIN)
    const { deps } = harness([{ name: 'gap' }, { name: 'sent-in', entering: true }], over as Partial<SettleDeps<FakePage>>)
    expect(await settleServedOrigin(ORIGIN, deps)).toBe(false)
    expect(workerAnswersTrusted(ORIGIN, nextTick())).toBe(false)
  })

  it('answers whether an origin has settled, waiting up to the bound for it to', async () => {
    beginSettling(ORIGIN)
    const waiting = settledOrigin(ORIGIN, 1_000)
    await settleServedOrigin(ORIGIN, harness([]).deps)
    expect(await waiting).toBe(true)
    expect(await settledOrigin(ORIGIN, 1)).toBe(true)
  })

  it('says no once the bound has passed without the origin settling, and yes if a later attempt settles it in time', async () => {
    beginSettling(ORIGIN)
    expect(await settledOrigin(ORIGIN, 10)).toBe(false)
    const waiting = settledOrigin(ORIGIN, 1_000)
    await settleServedOrigin(ORIGIN, harness([]).deps)
    expect(await waiting).toBe(true)
  })

  it('trusts nothing for an origin it was never asked to settle, or one that stopped being served', async () => {
    expect(workerAnswersTrusted(ORIGIN, nextTick())).toBe(false)
    beginSettling(ORIGIN)
    await settleServedOrigin(ORIGIN, harness([]).deps)
    expect(workerAnswersTrusted(ORIGIN, nextTick())).toBe(true)
    forgetSettling(ORIGIN)
    expect(workerAnswersTrusted(ORIGIN, nextTick())).toBe(false)
    expect(await settledOrigin(ORIGIN, 1)).toBe(false)
  })

  it('judges an origin by the origin of its address, however it is spelled', async () => {
    beginSettling('https://Kept.ETH:443/')
    await settleServedOrigin(ORIGIN, harness([]).deps)
    expect(workerAnswersTrusted('https://kept.eth', nextTick())).toBe(true)
    expect(workerAnswersTrusted('https://other.eth', nextTick())).toBe(false)
  })

  it('begins again when the shell serves the origin again, so documents of the earlier serving are not trusted', async () => {
    beginSettling(ORIGIN)
    await settleServedOrigin(ORIGIN, harness([]).deps)
    const earlier = nextTick()
    beginSettling(ORIGIN)
    expect(workerAnswersTrusted(ORIGIN, earlier)).toBe(false)
  })

  it('runs one attempt at a time', async () => {
    beginSettling(ORIGIN)
    const { deps, events } = harness([{ name: 'gap' }], { reload: async (page) => { events.push(`reload:${page.name}`); await new Promise((resolve) => setTimeout(resolve, 10)) } })
    const [first, second] = await Promise.all([settleServedOrigin(ORIGIN, deps), settleServedOrigin(ORIGIN, deps)])
    expect([first, second].filter(Boolean)).toHaveLength(1)
    expect(events.filter((event) => event === 'clear')).toHaveLength(1)
  })
})

describe('settling an origin whose pin moved to another build', () => {
  it('waits for every page that shows a document of the earlier build to show a new one before it removes anything, and loads none of them again itself', async () => {
    const tab = nextTick()
    const popup = nextTick()
    beginSettling(ORIGIN, true)
    const { deps, events } = harness([{ name: 'tab', shell: true, committedAt: tab }, { name: 'popup', shell: true, committedAt: popup }])
    expect(await settleServedOrigin(ORIGIN, deps)).toBe(true)
    expect(events[0]).toBe('host-knows')
    expect(events.slice(1, 3).sort()).toEqual(['renew:popup', 'renew:tab'])
    expect(events.at(-1)).toBe('clear')
    expect(events).toHaveLength(4)
    expect(events.some((event) => event.startsWith('reload:'))).toBe(false)
  })

  it('removes nothing while a page of the earlier build has not shown a new document, and stays unsettled when it never does', async () => {
    const earlier = nextTick()
    beginSettling(ORIGIN, true)
    const { deps, events } = harness([{ name: 'tab', shell: true, committedAt: earlier }], { renew: async () => await new Promise<void>(() => {}) })
    expect(await settleServedOrigin(ORIGIN, deps)).toBe(false)
    expect(events).toEqual(['host-knows'])
    expect(isUnsettled(ORIGIN)).toBe(true)
    expect(workerAnswersTrusted(ORIGIN, nextTick())).toBe(false)
  })

  it('loads a page its worker answered, which the update\'s cover loads once, no second time', async () => {
    const earlier = nextTick()
    beginSettling(ORIGIN, true)
    const { deps, events } = harness([{ name: 'answered-by-worker', shell: false, committedAt: earlier }])
    await settleServedOrigin(ORIGIN, deps)
    expect(events).toEqual(['host-knows', 'renew:answered-by-worker', 'clear'])
  })

  it('does not wait for a page whose document committed after the pin moved, and still removes what the earlier pages could have written', async () => {
    beginSettling(ORIGIN, true)
    const later = nextTick()
    const { deps, events } = harness([{ name: 'new', shell: true, committedAt: later }])
    expect(await settleServedOrigin(ORIGIN, deps)).toBe(true)
    expect(events).toEqual(['host-knows', 'clear'])
  })

  it('removes even when no page of the origin is open, since one may have been open and written a moment ago', async () => {
    beginSettling(ORIGIN, true)
    const { deps, events } = harness([])
    expect(await settleServedOrigin(ORIGIN, deps)).toBe(true)
    expect(events).toEqual(['host-knows', 'clear'])
  })

  it('counts a worker\'s answer only from a document that committed after the removal, not one that committed after the pin moved', async () => {
    beginSettling(ORIGIN, true)
    const afterMove = nextTick()
    const { deps } = harness([])
    expect(await settleServedOrigin(ORIGIN, deps)).toBe(true)
    expect(workerAnswersTrusted(ORIGIN, afterMove)).toBe(false)
    expect(workerAnswersTrusted(ORIGIN, nextTick())).toBe(true)
  })

  it('takes a pin that moves while the origin is still unsettled as moved from then on', async () => {
    beginSettling(ORIGIN)
    const earlier = nextTick()
    beginSettling(ORIGIN, true)
    const { deps, events } = harness([{ name: 'tab', shell: true, committedAt: earlier }])
    await settleServedOrigin(ORIGIN, deps)
    expect(events).toEqual(['host-knows', 'renew:tab', 'clear'])
  })

  it('does not settle on an attempt the pin moved under, which never waited for the pages of the earlier build: the next attempt waits for them, then removes', async () => {
    beginSettling(ORIGIN)
    const earlier = nextTick()
    let release: () => void = () => {}
    let reloads = 0
    const { deps, events } = harness([{ name: 'website' }, { name: 'tab', shell: true, committedAt: earlier }], {
      reload: async (page) => {
        events.push(`reload:${page.name}`)
        reloads += 1
        if (reloads === 1) await new Promise<void>((resolve) => { release = resolve })
      }
    })
    const first = settleServedOrigin(ORIGIN, deps)
    await new Promise<void>((resolve) => setTimeout(resolve, 5))
    expect(events).toEqual(['host-knows', 'reload:website'])
    beginSettling(ORIGIN, true)
    release()
    expect(await first).toBe(false)
    expect(events).not.toContain('renew:tab')
    expect(isUnsettled(ORIGIN)).toBe(true)
    expect(workerAnswersTrusted(ORIGIN, nextTick())).toBe(false)
    expect(await settleServedOrigin(ORIGIN, deps)).toBe(true)
    expect(events.indexOf('renew:tab')).toBeGreaterThan(-1)
    expect(events.at(-1)).toBe('clear')
    expect(events.lastIndexOf('clear')).toBeGreaterThan(events.indexOf('renew:tab'))
  })

  it('does not settle a serving a later one has taken over, so the later one is not trusted on the earlier one\'s removal', async () => {
    beginSettling(ORIGIN, true)
    let release: () => void = () => {}
    const { deps } = harness([], { hostKnows: async () => await new Promise<void>((resolve) => { release = resolve }) })
    const first = settleServedOrigin(ORIGIN, deps)
    forgetSettling(ORIGIN)
    beginSettling(ORIGIN, true)
    release()
    expect(await first).toBe(false)
    expect(workerAnswersTrusted(ORIGIN, nextTick())).toBe(false)
    expect(isUnsettled(ORIGIN)).toBe(true)
  })

  it('says an origin it is not settling, and one it has settled, is not unsettled', async () => {
    expect(isUnsettled(ORIGIN)).toBe(false)
    beginSettling(ORIGIN)
    expect(isUnsettled(ORIGIN)).toBe(true)
    await settleServedOrigin(ORIGIN, harness([]).deps)
    expect(isUnsettled(ORIGIN)).toBe(false)
  })
})

describe('retryDelayMs', () => {
  it('doubles from three seconds to a minute and stays there, so an origin whose host is slow is tried for as long as it is served without the tries crowding the host', () => {
    expect([1, 2, 3, 4, 5, 6, 20].map(retryDelayMs)).toEqual([3_000, 6_000, 12_000, 24_000, 48_000, 60_000, 60_000])
  })
})
