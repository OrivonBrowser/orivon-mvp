// What the routes are told of the tabs, over the real listeners: which tunnel Orivon's own requests about a website take.

import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { PageWay } from '../../route/route-state.js'
import type { TabTunnelChoice } from '../../route/tab-tunnel.js'

const defaultSession = {}
vi.mock('electron', () => ({ webContents: { fromId: () => undefined }, app: { isPackaged: true }, session: { defaultSession } }))

const { installTabTunnel } = await import('../install-tab-tunnel.js')
const { noteWorksFor } = await import('../../sessions/page-way.js')
const { choiceOfPage, noteReadFor, setTabTunnelSource, tabKindShowing } = await import('../../route/tab-tunnel.js')

const SITE = 'https://news.example'

interface Tab { readonly choice?: TabTunnelChoice, url: string, readonly contents: EventEmitter }
let app: EventEmitter
let tabs: Map<string, Tab>
let nextId = 1

beforeEach(() => {
  app = new EventEmitter()
  tabs = new Map()
  const entry = { window: { isDestroyed: () => false }, tabs: { ids: () => [...tabs.keys()], record: (id: string) => { const tab = tabs.get(id); return tab === undefined ? undefined : { tunnelChoice: tab.choice } }, liveWebContents: (id: string) => tabs.get(id)?.contents } }
  installTabTunnel.install(app as never, { windows: { all: () => [entry] } } as never, {} as never, {} as never)
})
afterEach(() => { setTabTunnelSource(undefined) })

function open (id: string, way: PageWay, choice?: TabTunnelChoice): { readonly load: (url: string) => void, readonly redirect: (url: string) => void } {
  const contents = Object.assign(new EventEmitter(), { id: nextId++, getType: () => 'window', isDestroyed: () => false, session: {}, getURL: () => tabs.get(id)?.url ?? '' })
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

it('follows the page for what Orivon reads for it: by the tunnel it ran in, after its tab has gone too', () => {
  open('tunnelled', 'socks5', 'socks5').load(`${SITE}/`)
  const id = nextId - 1
  tabs.delete('tunnelled')
  expect(choiceOfPage(id)).toBe('socks5')
  open('direct', 'own').load(`${SITE}/`)
  expect(choiceOfPage(nextId - 1)).toBeUndefined()

  const files = 'https://files.example'
  noteReadFor(files, id)
  expect(tabKindShowing(files), 'what the page named is read through its tunnel').toBe('socks5')
  noteReadFor(files, nextId - 1)
  expect(tabKindShowing(files), 'and directly for a direct page').toBeUndefined()
})
