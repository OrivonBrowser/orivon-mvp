import { describe, expect, it, vi } from 'vitest'
import type { ClearDataOptions, Cookie, CookiesSetDetails } from 'electron'

// removeHostCookies lives in a module whose imports reach 'electron'; the test gives it an empty one.
vi.mock('electron', () => ({ app: { getPath: vi.fn(() => '/nowhere') }, session: {}, WebContentsView: class {} }))

const { removeHostCookies } = await import('../../site-storage/site-storage-runner.js')
import type { CopySession } from '../../site-storage/site-storage-runner.js'
import { browserStorageStep, deleteSiteData, ownPartitions } from '../delete-site-data.js'

const ORIGIN = 'https://docs.example.com'

const cookie = (name: string, domain: string, hostOnly = true): Cookie => ({ name, value: '1', domain, hostOnly, path: '/', secure: true, httpOnly: false, sameSite: 'lax', session: false, expirationDate: 4_000_000_000 })

/** The registrable domain of a test host: its last two labels. */
const registrable = (host: string): string => host.split('.').slice(-2).join('.')

interface FakeSession extends CopySession {
  readonly jar: Cookie[]
  readonly clears: Array<ClearDataOptions | undefined>
  clearData: (options?: ClearDataOptions) => Promise<void>
}

/** A session as Electron's is documented to behave: clearing cookies filtered by origin takes the cookies of the whole registrable domain. */
function fakeSession (jar: Cookie[] = []): FakeSession {
  const clears: Array<ClearDataOptions | undefined> = []
  return {
    jar,
    clears,
    clearData: async (options?: ClearDataOptions) => {
      clears.push(options)
      const clearsCookies = options?.dataTypes === undefined || options.dataTypes.includes('cookies')
      if (!clearsCookies) return
      if (options?.origins === undefined) { jar.splice(0); return }
      const domains = options.origins.map((origin) => registrable(new URL(origin).hostname))
      for (let at = jar.length - 1; at >= 0; at--) if (domains.includes(registrable((jar[at] as Cookie).domain?.replace(/^\./, '') ?? ''))) jar.splice(at, 1)
    },
    cookies: {
      get: async (filter) => jar.filter((c) => { const d = (c.domain ?? '').replace(/^\./, ''); return filter.domain === undefined || d === filter.domain || d.endsWith(`.${filter.domain}`) }),
      set: async (details: CookiesSetDetails) => {
        if (details.expirationDate === undefined || details.expirationDate > 1) return
        const host = new URL(details.url).hostname
        const same = (c: Cookie): boolean => c.name === details.name && (details.domain === undefined ? c.hostOnly === true && c.domain === host : c.hostOnly !== true && (c.domain ?? '').replace(/^\./, '') === details.domain.replace(/^\./, ''))
        for (let at = jar.length - 1; at >= 0; at--) if (same(jar[at] as Cookie)) jar.splice(at, 1)
      }
    }
  }
}

function siblings (): Cookie[] {
  return [
    cookie('own', 'docs.example.com'),
    cookie('own-domain', 'docs.example.com', false),
    cookie('mail', 'mail.example.com'),
    cookie('root', 'example.com'),
    cookie('parent', 'example.com', false),
    cookie('other-site', 'unrelated.org')
  ]
}

const step = (shared: CopySession[], own?: FakeSession, cleared: (origin: string) => void = () => {}) => browserStorageStep({ ownSession: () => own, sharedSessions: () => shared, removeCookies: removeHostCookies, cleared })

describe('the step that clears a site\'s browser storage', () => {
  it('(the fake) an origin-filtered clear that includes cookies takes the sibling sites\' as well, as Electron documents', async () => {
    const shared = fakeSession(siblings())
    await shared.clearData({ origins: [ORIGIN] })
    expect(shared.jar.map((c) => c.name)).toEqual(['other-site'])
  })

  it('signs the person out of the site and of no sibling: only the cookies of its own host go from a shared session', async () => {
    const shared = fakeSession(siblings())
    expect(await deleteSiteData({ refusals: [], steps: [step([shared])] }, ORIGIN)).toEqual({ ok: true, failed: [] })
    expect(shared.jar.map((c) => c.name).sort()).toEqual(['mail', 'other-site', 'parent', 'root'])
  })

  it('clears every kind of data of the origin from a shared session except cookies, which Electron would take for the whole domain', async () => {
    const shared = fakeSession(siblings())
    await deleteSiteData({ refusals: [], steps: [step([shared])] }, ORIGIN)
    expect(shared.clears).toHaveLength(1)
    const [options] = shared.clears as [ClearDataOptions]
    expect(options.origins).toEqual([ORIGIN])
    expect(options.dataTypes).not.toContain('cookies')
    expect([...(options.dataTypes ?? [])].sort()).toEqual(['backgroundFetch', 'cache', 'downloads', 'fileSystems', 'indexedDB', 'localStorage', 'serviceWorkers', 'webSQL'])
  })

  it('treats every shared session alike: the default one and a tunnel profile\'s', async () => {
    const first = fakeSession(siblings())
    const second = fakeSession(siblings())
    await deleteSiteData({ refusals: [], steps: [step([first, second])] }, ORIGIN)
    for (const shared of [first, second]) expect(shared.jar.map((c) => c.name).sort()).toEqual(['mail', 'other-site', 'parent', 'root'])
  })

  it('clears the session that holds only this site whole, cookies included, and asks for none when the site has none', async () => {
    const own = fakeSession([cookie('only', 'docs.example.com'), cookie('mail', 'mail.example.com')])
    const shared = fakeSession(siblings())
    await deleteSiteData({ refusals: [], steps: [step([shared], own)] }, ORIGIN)
    expect(own.clears).toEqual([undefined])
    expect(own.jar).toEqual([])
    const asked = vi.fn(() => undefined)
    await deleteSiteData({ refusals: [], steps: [browserStorageStep({ ownSession: asked, sharedSessions: () => [], removeCookies: removeHostCookies, cleared: () => {} })] }, ORIGIN)
    expect(asked).toHaveBeenCalledWith(ORIGIN)
  })

  it('reports the sessions cleared only when they all were, and names itself when one failed', async () => {
    const cleared = vi.fn()
    const broken: CopySession = { ...fakeSession(), clearData: async () => { throw new Error('the profile is read-only') } }
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const report = await deleteSiteData({ refusals: [], steps: [step([fakeSession(), broken], undefined, cleared)] }, ORIGIN)
    error.mockRestore()
    expect(report).toEqual({ ok: false, failed: ['browser storage'] })
    expect(cleared).not.toHaveBeenCalled()
    await deleteSiteData({ refusals: [], steps: [step([fakeSession()], undefined, cleared)] }, ORIGIN)
    expect(cleared).toHaveBeenCalledExactlyOnceWith(ORIGIN)
  })
})

describe('the storage step, for the pages the site showed inside itself', () => {
  it('clears each of their sessions whole', async () => {
    const shown = fakeSession([cookie('signed-in', 'mail.example.com')])
    const step = browserStorageStep({ ownSession: () => undefined, sharedSessions: () => [], shownSessions: () => [shown], removeCookies: removeHostCookies, cleared: () => {} })
    await step.run(ORIGIN)
    expect(shown.clears).toEqual([undefined])
    expect(shown.jar).toEqual([])
  })
})

describe('which origins have a partition of their own to clear', () => {
  const none = { onDisk: () => false, pinned: async () => [] as string[] }

  it('is still known when the clear is tried again, after the pin that said so is gone', async () => {
    let pinned = [ORIGIN]
    const partitions = ownPartitions({ ...none, pinned: async () => pinned })
    expect(await partitions.has(ORIGIN)).toBe(true)
    pinned = []
    expect(await partitions.has(ORIGIN)).toBe(true)
    partitions.cleared(ORIGIN)
    expect(await partitions.has(ORIGIN)).toBe(false)
  })

  it('keeps an origin a handler was serving until it is cleared', async () => {
    const partitions = ownPartitions(none)
    partitions.served(ORIGIN)
    expect(await partitions.has(ORIGIN)).toBe(true)
    expect(await partitions.has(ORIGIN)).toBe(true)
  })

  it('finds a partition on disk whether or not the pins can be read', async () => {
    const partitions = ownPartitions({ onDisk: () => true, pinned: async () => { throw new Error('unreadable') } })
    expect(await partitions.has(ORIGIN)).toBe(true)
  })

  it('has none for an origin nothing names, so none is made to be cleared', async () => {
    expect(await ownPartitions(none).has(ORIGIN)).toBe(false)
  })
})
