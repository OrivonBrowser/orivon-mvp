import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOCAL_FILES_PARTITION } from '../../local-files/partition.js'
import { setLocalSessionPreparer } from '../../local-files/local-partition.js'
import { profilePartitionFor } from '../../route/site-partition.js'
import { setSiteRoutes, setSiteSessionEnsurer } from '../../route/site-routes.js'

// makeTabView builds a WebContentsView and tabSessionFor reads `session`: both are replaced by what records them.
const { fromPartition, defaultSession } = vi.hoisted(() => ({
  defaultSession: { name: 'default' },
  fromPartition: vi.fn((partition: string) => ({ name: partition }))
}))
vi.mock('electron', () => ({
  session: { defaultSession, fromPartition },
  WebContentsView: vi.fn().mockImplementation(function (this: { webContents: unknown, setBackgroundColor: unknown }) {
    this.webContents = { on: vi.fn() }
    this.setBackgroundColor = vi.fn()
  })
}))
vi.mock('../../../loader/electron/serve.js', () => ({ isOriginServedFromCacheSync: () => false }))

const { prepareTabPartition, partitionForTab } = await import('../tab-partition.js')
const { tabSessionFor } = await import('../tab-session.js')
const { makeTabView } = await import('../tab-view.js')

const SITE = 'https://news.example'
const OTHER = 'https://other.example'
const NYM = profilePartitionFor('nym', SITE)
const calls: string[] = []
const ensureSite = vi.fn((partition: string, wake: boolean) => { calls.push(`site ${partition} wake=${String(wake)}`) })
const prepareLocal = vi.fn((partition: string) => { calls.push(`local ${partition}`) })

beforeEach(() => {
  calls.length = 0
  fromPartition.mockClear()
  setSiteSessionEnsurer(ensureSite)
  setLocalSessionPreparer(prepareLocal)
  setSiteRoutes({ profileFor: (origin) => origin === SITE ? 'nym' : undefined })
})
afterEach(() => { setSiteRoutes(undefined); setSiteSessionEnsurer(undefined); setLocalSessionPreparer(undefined) })

describe('prepareTabPartition', () => {
  it('prepares nothing for the shared session', () => {
    prepareTabPartition(undefined, true)
    prepareTabPartition(undefined, false)
    expect(calls).toEqual([])
  })

  it('has a tunnel profile held on its route, waking the extensions only for a view that is about to be built', () => {
    prepareTabPartition(NYM, true)
    prepareTabPartition(NYM, false)
    expect(calls).toEqual([`site ${NYM} wake=true`, `site ${NYM} wake=false`])
  })

  it('makes the local-files session ready to load files, and does not read it as a tunnel profile', () => {
    prepareTabPartition(LOCAL_FILES_PARTITION, true)
    expect(calls).toEqual([`local ${LOCAL_FILES_PARTITION}`])
  })

  it('leaves a session of an app alone: it is no profile and no local session', () => {
    prepareTabPartition('persist:orivon-app-abc', true)
    expect(calls).toEqual([])
  })
})

describe('tabSessionFor', () => {
  it('is the default session for an address with no session of its own, with nothing prepared', () => {
    expect(tabSessionFor(`${OTHER}/`, undefined, false)).toBe(defaultSession)
    expect(fromPartition).not.toHaveBeenCalled()
    expect(calls).toEqual([])
  })

  it('is the tunnel profile\'s session for a website with a tunnel entry, or for a tab with a tunnel choice, prepared first', () => {
    expect(tabSessionFor(`${SITE}/a`, undefined, false)).toEqual({ name: NYM })
    expect(calls).toEqual([`site ${NYM} wake=false`])
    expect(tabSessionFor(`${OTHER}/`, 'socks5', true)).toEqual({ name: profilePartitionFor('socks5', OTHER) })
    expect(calls.at(-1)).toBe(`site ${profilePartitionFor('socks5', OTHER)} wake=true`)
  })

  it('is the local-files session for a file', () => {
    expect(tabSessionFor('file:///tmp/a.html', undefined, false)).toEqual({ name: LOCAL_FILES_PARTITION })
    expect(calls).toEqual([`local ${LOCAL_FILES_PARTITION}`])
  })
})

describe('a view and tabSessionFor prepare the same session', () => {
  const TARGETS: ReadonlyArray<[string, Parameters<typeof tabSessionFor>[1]]> = [
    [`${SITE}/`, undefined], [`${SITE}/x?y#z`, 'direct'], [`${OTHER}/`, undefined], [`${OTHER}/`, 'nym'], [`${OTHER}/`, 'socks5'], [`${OTHER}/`, 'direct'],
    ['file:///tmp/a.html', undefined], ['about:blank', undefined], ['http://localhost:3000/', undefined], ['http://localhost:3000/', 'nym']
  ]

  it.each(TARGETS)('for %s with the choice %s', (target, choice) => {
    makeTabView('preload.js', partitionForTab(target, choice))
    const viewCalls = [...calls]
    calls.length = 0
    tabSessionFor(target, choice, true)
    expect(calls).toEqual(viewCalls)
    const partition = partitionForTab(target, choice)
    expect(fromPartition.mock.calls.map((call) => call[0])).toEqual(partition === undefined ? [] : [partition])
  })

  it('differs only in the wake flag when the request has no view', () => {
    makeTabView('preload.js', NYM)
    const viewCalls = [...calls]
    calls.length = 0
    tabSessionFor(`${SITE}/`, undefined, false)
    expect(calls).toEqual(viewCalls.map((call) => call.replace('wake=true', 'wake=false')))
  })
})
