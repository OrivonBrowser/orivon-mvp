// What the routes are told of the tabs, over the real listeners: which tunnel Orivon's own requests about a website take.

import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { PageWay } from '../../route/route-state.js'
import type { TabTunnelChoice } from '../../route/tab-tunnel.js'

const defaultSession = {}
const made = new Map<number, unknown>()
vi.mock('electron', () => ({ webContents: { fromId: (id: number) => made.get(id) }, app: { isPackaged: true }, session: { defaultSession } }))

const { installTabTunnel } = await import('../install-tab-tunnel.js')
const { noteWorksFor, wayOfReadsFor } = await import('../../sessions/page-way.js')
const { readingAs } = await import('../../route/read-way.js')
const { choiceOfPage, isInTab, setTabTunnelSource, tabKindShowing } = await import('../../route/tab-tunnel.js')

const SITE = 'https://news.example'

interface Tab { readonly choice?: TabTunnelChoice, url: string, readonly contents: EventEmitter }
let app: EventEmitter
let tabs: Map<string, Tab>
let nextId = 1

beforeEach(() => {
  app = new EventEmitter()
  tabs = new Map()
  const entry = { window: { isDestroyed: () => false }, tabs: { ids: () => [...tabs.keys()], record: (id: string) => { const tab = tabs.get(id); return tab === undefined ? undefined : { tunnelChoice: tab.choice } }, liveWebContents: (id: string) => tabs.get(id)?.contents } }
  installTabTunnel.install(app as never, { windows: { all: () => [entry], findTab: (contents: unknown) => { const found = [...tabs].find(([, tab]) => tab.contents === contents); return found === undefined ? null : { window: entry, tabId: found[0] } } } } as never, {} as never, {} as never)
})
afterEach(() => { setTabTunnelSource(undefined) })

function open (id: string, way: PageWay, choice?: TabTunnelChoice): { readonly load: (url: string) => void, readonly redirect: (url: string) => void } {
  const contents = Object.assign(new EventEmitter(), { id: nextId++, getType: () => 'window', isDestroyed: () => false, session: {}, getURL: () => tabs.get(id)?.url ?? '' })
  made.set(contents.id, contents)
  noteWorksFor(contents, way)
  tabs.set(id, { url: '', contents, ...(choice === undefined ? {} : { choice }) })
  app.emit('web-contents-created', {}, contents)
  const tell = (event: string) => (url: string): void => {
    contents.emit(event, { url, isMainFrame: true, isSameDocument: false })
    const tab = tabs.get(id)
    if (tab !== undefined) tab.url = url
  }
  return { load: tell('did-start-navigation'), redirect: tell('did-redirect-navigation') }
}

it('asks about a website through the tunnel of the tab that shows it, then of the one that last did, and directly when only a direct tab shows it', () => {
  const direct = open('direct', 'own')
  direct.load(`${SITE}/`)
  expect(tabKindShowing(SITE)).toBeUndefined()

  open('tunnelled', 'nym', 'nym').load(`${SITE}/`)
  expect(tabKindShowing(SITE)).toBe('nym')

  tabs.delete('tunnelled')
  expect(tabKindShowing(SITE), 'the direct tab still shows it, and loaded nothing since').toBeUndefined()

  direct.load('https://elsewhere.example/')
  expect(tabKindShowing(SITE), 'no tab shows it: its files may still be being kept').toBe('nym')
  direct.load(`${SITE}/again`)
  direct.load('https://elsewhere.example/')
  expect(tabKindShowing(SITE), 'last opened with no tunnel').toBeUndefined()
})

it('knows the website a redirect leads to before its page is there', () => {
  const tunnelled = open('tunnelled', 'socks5', 'socks5')
  tunnelled.load('https://first.example/')
  tunnelled.redirect(`${SITE}/`)
  tabs.delete('tunnelled')
  expect(tabKindShowing(SITE)).toBe('socks5')
})

it('follows the page for what Orivon reads for it: by the tunnel it ran in, after its tab has gone too', async () => {
  open('tunnelled', 'socks5', 'socks5').load(`${SITE}/`)
  const id = nextId - 1
  tabs.delete('tunnelled')
  expect(choiceOfPage(id)).toBe('socks5')
  open('direct', 'own').load(`${SITE}/`)
  expect(choiceOfPage(nextId - 1)).toBeUndefined()

  const readFor = async (page: number): Promise<string | undefined> => await readingAs(wayOfReadsFor(page), async () => tabKindShowing(SITE))
  expect(await readFor(id), 'through its tunnel, though a direct tab shows the same address').toBe('socks5')
  open('another', 'nym', 'nym').load(`${SITE}/`)
  expect(await readFor(id)).toBe('socks5')
  expect(await readFor(nextId - 2), 'and directly for the direct page, though a tab in a tunnel shows it').toBeUndefined()
  expect(tabKindShowing(SITE), 'a read for a page changes nothing for the reads of others').toBe('nym')
})

it('says whether a page is a tab\'s, and follows the choice of the tab for a page that runs in no tunnel of its own', () => {
  open('dashboard', 'own', 'socks5')
  const id = nextId - 1
  expect([isInTab(id), choiceOfPage(id), wayOfReadsFor(id)]).toEqual([true, 'socks5', 'socks5'])
  tabs.delete('dashboard')
  expect([isInTab(id), choiceOfPage(id), wayOfReadsFor(id)]).toEqual([false, undefined, 'own'])
  expect(isInTab(9999)).toBe(false)
})
