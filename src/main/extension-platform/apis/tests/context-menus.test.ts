import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BaseWindow, ContextMenuParams, Extension, WebContents } from 'electron'
import { matchesExtensionUrlPattern } from '../../../extensions/url-pattern.js'
import { resetExtensionPolicy, setExtensionPolicy } from '../../policy.js'
import type { PlatformCore, TabDetailsSource } from '../../types.js'

vi.mock('electron', () => ({
  session: {},
  Menu: class { items: unknown[] = []; append (item: unknown): void { this.items.push(item) } },
  MenuItem: class { constructor (options: object) { Object.assign(this, options) } },
  nativeImage: { createFromPath: (file: string) => ({ isEmpty: () => false, resize: (size: { width: number }) => `${file}@${size.width}` }) }
}))

const { installContextMenus } = await import('../context-menus.js')

const A = 'a'.repeat(32)
const B = 'b'.repeat(32)

beforeEach(() => {
  resetExtensionPolicy()
  setExtensionPolicy({ matchesPattern: matchesExtensionUrlPattern })
  vi.restoreAllMocks()
})

function setup (manifests: Record<string, object> = {}) {
  const handlers = new Map<string, { run: (call: unknown, ...args: unknown[]) => unknown, options: unknown }>()
  const order: unknown[][] = []
  let unload: (event: unknown, extension: { id: string }) => void = () => {}
  const loaded = new Set([A, B])
  const session = {
    extensions: {
      on: (_name: string, listener: typeof unload) => { unload = listener },
      getExtension: (id: string) => loaded.has(id) ? { id, name: id === A ? 'Ay' : 'Bee', path: '/ext', manifest: manifests[id] ?? { manifest_version: 3 } } : null
    }
  }
  const tab = { id: 3, session, isDestroyed: () => false } as unknown as WebContents
  const host = { menuItemClicked: (id: string, contents: unknown) => { order.push(['hook', id, contents === tab]) } }
  const window = {} as BaseWindow
  const record = { currentWindow: () => ({}), frontTab: (_window: BaseWindow) => tab as WebContents | undefined }
  const router = {
    handle: (name: string, run: never, options: unknown) => { handlers.set(name, { run, options }) },
    send: (id: string, event: string, ...args: unknown[]) => { order.push(['event', id, event, ...args]) }
  }
  const details = { asInvoked: (_extension: Extension, t: WebContents) => ({ id: t.id, url: 'seen' }) as never }
  const api = installContextMenus({ session, host, record, router } as unknown as PlatformCore, details as unknown as TabDetailsSource)
  const call = (name: string, id: string, ...args: unknown[]): void => { handlers.get(`contextMenus.${name}`)?.run({ extension: { id } }, ...args) }
  const params = (more: Partial<ContextMenuParams> = {}): ContextMenuParams => ({ pageURL: 'https://a.example/', frameURL: '', linkURL: '', srcURL: '', selectionText: '', mediaType: 'none', isEditable: false, frame: { parent: null }, ...more }) as ContextMenuParams
  return {
    api, handlers, order, record, host, tab, session, params, window,
    create: (id: string, props: object) => { call('create', id, props) },
    call,
    unload: (id: string) => { unload({}, { id }) },
    menu: (more?: Partial<ContextMenuParams>): any[] => api.pageItems(tab, params(more))
  }
}

const labels = (items: any[]): unknown[] => items.map((item) => item.submenu === undefined ? item.label : [item.label, labels(item.submenu.items)])

describe('the chrome.contextMenus handlers', () => {
  it('are create, remove and removeAll, each needing the permission', () => {
    const { handlers } = setup()
    expect([...handlers].map(([name, each]) => [name, each.options])).toEqual(
      ['create', 'remove', 'removeAll'].map((name) => [`contextMenus.${name}`, { permission: 'contextMenus' }]))
  })
})

describe('entries of two extensions', () => {
  it('keep their own under the same id, and remove and removeAll reach only the caller', () => {
    const s = setup()
    s.create(A, { id: '1', title: 'first' })
    s.create(B, { id: '1', title: 'second' })
    expect(labels(s.menu())).toEqual(['first', 'second'])
    s.call('remove', B, '1')
    expect(labels(s.menu())).toEqual(['first'])
    s.create(B, { id: '1', title: 'second' })
    s.call('removeAll', B)
    expect(labels(s.menu())).toEqual(['first'])
  })

  it("take no entry under another extension's item or group", () => {
    const s = setup()
    s.create(A, { id: 'x', title: 'one' })
    s.create(A, { id: 'y', title: 'two' })
    s.create(B, { id: 'z', title: 'inside', parentId: 'x' })
    s.create(B, { id: 'w', title: 'grouped', parentId: `group${A}` })
    s.create(B, { id: 'v', title: 'grouped', parentId: A })
    expect(labels(s.menu())).toEqual([['Ay', ['one', 'two']]])
  })

  it('nest under their own, a numbered parent included', () => {
    const s = setup()
    s.create(A, { id: 1, title: 'parent' })
    s.create(A, { id: 2, title: 'child', parentId: '1' })
    expect(labels(s.menu())).toEqual([['parent', ['child']]])
  })

  it('are not lost to an entry that cannot be shown', () => {
    const s = setup()
    s.create(A, { id: 'x', title: 'kept' })
    s.create(B, { id: 'y', title: 'bad', type: 'nonsense' })
    s.create(B, { id: 'e', title: 'bad', enabled: 'yes' })
    s.create(B, { id: 't', title: 5 })
    s.create(B, { id: 'n' })
    s.create(B, { id: 'p', title: 'bad', targetUrlPatterns: 'x' })
    s.create(B, undefined as never)
    s.create(B, { id: A, title: 'named like an extension' })
    expect(labels(s.menu())).toEqual(['kept', 'named like an extension'])
  })

  it('stand in the order each extension first stored one, entries in creation order', () => {
    const s = setup()
    s.create(B, { id: 1, title: 'b' })
    s.create(A, { id: 1, title: 'a' })
    s.call('removeAll', B)
    s.create(B, { id: 2, title: 'b2' })
    expect(labels(s.menu())).toEqual(['b2', 'a'])
  })

  it('are replaced by a second create of the same id, and dropped on unload', () => {
    const s = setup()
    s.create(A, { id: 'x', title: 'old' })
    s.create(A, { id: 'x', title: 'new' })
    s.create(B, { id: 'x', title: 'other' })
    expect(labels(s.menu())).toEqual(['new', 'other'])
    s.unload(A)
    expect(labels(s.menu())).toEqual(['other'])
  })

  it('takes a removed parent\'s children with it', () => {
    const s = setup()
    s.create(A, { id: 'p', title: 'p' })
    s.create(A, { id: 'c', title: 'c', parentId: 'p' })
    s.create(A, { id: 'g', title: 'g', parentId: 'c' })
    s.call('remove', A, 'p')
    s.create(A, { id: 'p', title: 'p' })
    expect(labels(s.menu())).toEqual(['p'])
    s.call('remove', A, 'unknown')
  })
})

describe('the page menu', () => {
  it('is empty for a tab of another session or a gone one', () => {
    const s = setup()
    s.create(A, { id: 'x', title: 't' })
    expect(s.api.pageItems({ session: {}, isDestroyed: () => false } as unknown as WebContents, s.params())).toEqual([])
    expect(s.api.pageItems({ isDestroyed: () => true } as unknown as WebContents, s.params())).toEqual([])
  })

  it('shows entries whose context the click has, and which are visible', () => {
    const s = setup()
    s.create(A, { id: 1, title: 'sel', contexts: ['selection'] })
    s.create(B, { id: 2, title: 'img', contexts: 'image' })
    s.create(B, { id: 3, title: 'gone', contexts: ['all'], visible: false })
    expect(labels(s.menu())).toEqual([])
    expect(labels(s.menu({ selectionText: 'q' }))).toEqual(['sel'])
    expect(labels(s.menu({ mediaType: 'image' }))).toEqual(['img'])
  })

  it('judges target and document patterns, by match pattern or by a glob of stars', () => {
    const s = setup()
    s.create(A, { id: 1, title: 'target', contexts: ['all'], targetUrlPatterns: ['https://t.example/*'] })
    s.create(B, { id: 2, title: 'doc', contexts: ['all'], documentUrlPatterns: ['*a.ex*ple/'] })
    s.create(B, { id: 3, title: 'never', contexts: ['all'], documentUrlPatterns: ['(a+)+$', '.*'] })
    expect(labels(s.menu({ linkURL: 'https://other.example/' }))).toEqual(['doc'])
    expect(labels(s.menu({ linkURL: 'https://t.example/x' }))).toEqual(['target', 'doc'])
    expect(labels(s.menu({ srcURL: 'https://other.example/', linkURL: 'https://t.example/x' }))).toEqual(['doc'])
    expect(labels(s.menu())).toEqual(['target', 'doc'])
    expect(labels(s.menu({ frameURL: 'https://frame.example/' }))).toEqual(['target'])
  })

  it('answers a hostile pattern at once', () => {
    const s = setup()
    s.create(A, { id: 1, title: 't', documentUrlPatterns: [`${'*a'.repeat(200)}b`] })
    expect(s.menu({ pageURL: `https://a.example/${'a'.repeat(20000)}` })).toEqual([])
  })

  it('shows a child only inside a shown parent, no orphan and no circle', () => {
    const s = setup()
    s.create(A, { id: 'p', title: 'p', contexts: ['link'] })
    s.create(A, { id: 'c', title: 'c', contexts: ['all'], parentId: 'p' })
    s.create(A, { id: 'o', title: 'o', parentId: 'missing' })
    s.create(A, { id: 'l1', title: 'l1', parentId: 'l2' })
    s.create(A, { id: 'l2', title: 'l2', parentId: 'l1' })
    expect(labels(s.menu())).toEqual([])
    expect(labels(s.menu({ linkURL: 'https://a.example/' }))).toEqual([['p', ['c']]])
    s.create(B, { id: '1', title: 'one' })
    s.create(B, { id: 1, title: 'numbered', parentId: '1' })
    expect(labels(s.menu())).toEqual([['one', ['numbered']]])
  })

  it('puts the icon on a lone item, or on the group of several, never on a child', () => {
    const s = setup({ [A]: { manifest_version: 3, action: { default_icon: { 16: 'small.png', 48: '/big.png' } } } })
    s.create(A, { id: 1, title: 'one' })
    expect(s.menu()[0].icon).toBe('/ext/big.png@16')
    s.create(A, { id: 2, type: 'separator' })
    const [group] = s.menu()
    expect([group.label, group.icon, group.id]).toEqual(['Ay', '/ext/big.png@16', undefined])
    expect(group.submenu.items.map((i: any) => [i.label, i.type, i.icon])).toEqual([['one', 'normal', undefined], ['', 'separator', undefined]])
  })

  it('reads no icon outside the folder, and takes the v2 and plain icons', () => {
    const icon = (manifest: object): unknown => {
      const s = setup({ [A]: manifest })
      s.create(A, { id: 1, title: 'one' })
      return s.menu()[0].icon
    }
    expect(icon({ manifest_version: 3, icons: { 32: '../../etc/x.png' } })).toBeUndefined()
    expect(icon({ manifest_version: 2, browser_action: { default_icon: 'b.png' } })).toBe('/ext/b.png@16')
    expect(icon({ manifest_version: 3, icons: { 32: 'i.png' } })).toBe('/ext/i.png@16')
    expect(icon({ manifest_version: 3 })).toBeUndefined()
  })

  it('writes the selection for every %s, and gives enabled only when asked', () => {
    const s = setup()
    s.create(A, { id: 7, title: 'find %s or %s', contexts: ['all'] })
    const [item] = s.menu({ selectionText: "$'x" })
    expect([item.label, item.id, 'enabled' in item]).toEqual(["find $'x or $'x", '7', false])
    expect(s.menu()[0].label).toBe('find %s or %s')
    s.create(A, { id: 7, title: 't', enabled: false })
    expect(s.menu()[0].enabled).toBe(false)
  })

  it('loses only the items of an extension that cannot be built', () => {
    const s = setup({ [A]: null as never })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    s.create(A, { id: 1, title: 'broken' })
    s.create(B, { id: 1, title: 'fine' })
    s.session.extensions.getExtension = ((id: string) => ({ id, name: id, path: '/ext', get manifest () { if (id === A) throw new Error('x'); return {} } })) as never
    expect(labels(s.menu())).toEqual(['fine'])
  })
})

describe("the button's menu", () => {
  it('has the entries of the button contexts, nested, %s as written, no patterns, no icons', () => {
    const s = setup({ [A]: { manifest_version: 3, icons: { 16: 'i.png' } } })
    s.create(A, { id: 'a', title: 'a %s', contexts: ['action'], targetUrlPatterns: ['https://no.example/*'] })
    s.create(A, { id: 'b', title: 'b', contexts: ['browser_action'] })
    s.create(A, { id: 'c', title: 'c', contexts: ['page_action'] })
    s.create(A, { id: 'd', title: 'd', contexts: ['all'], parentId: 'a' })
    s.create(A, { id: 'e', title: 'e' })
    s.create(A, { id: 'f', title: 'f', contexts: ['action'], visible: false })
    const items: any[] = s.api.actionItems(A, s.window)
    expect(labels(items)).toEqual([['a %s', ['d']], 'b', 'c'])
    expect(items[1].icon).toBeUndefined()
  })

  it('is empty with no tab in front or for an unknown extension', () => {
    const s = setup()
    s.create(A, { id: 'a', title: 'a', contexts: ['action'] })
    expect(s.api.actionItems('c'.repeat(32), s.window)).toEqual([])
    s.record.frontTab = () => undefined
    expect(s.api.actionItems(A, s.window)).toEqual([])
  })

  it("is for the tab in front of the button's own window, and none without one", () => {
    const s = setup()
    s.create(A, { id: 'a', title: 'a', contexts: ['action'] })
    const other = {} as BaseWindow
    s.record.frontTab = (window) => window === s.window ? s.tab : undefined
    expect(s.api.actionItems(A, other)).toEqual([])
    expect(s.api.actionItems(A, undefined)).toEqual([])
    expect(s.api.actionItems(A, s.window)).toHaveLength(1)
  })

  it('acts on the tab in front when it was built, with no page facts', () => {
    const s = setup()
    s.create(A, { id: 'a', title: 'a', contexts: ['action'] })
    const [item]: any[] = s.api.actionItems(A, s.window)
    item.click()
    expect(s.order[1]?.[3]).toMatchObject({ menuItemId: 'a', editable: false })
    expect(s.order[1]?.[3]).not.toHaveProperty('frameId')
    expect((s.order[1]?.[3] as any).mediaType).toBeUndefined()
  })
})

describe('a click', () => {
  it('tells the host, with the tab, before onClicked goes to that extension alone', () => {
    const s = setup()
    s.create(A, { id: 5, title: 'x', contexts: ['all'] })
    s.menu({ linkURL: 'https://l.example/', isEditable: true })[0].click()
    expect(s.order.map((o) => o.slice(0, 3))).toEqual([['hook', A, true], ['event', A, 'contextMenus.onClicked']])
    expect(s.order[1]?.[3]).toEqual({
      menuItemId: 5, selectionText: '', linkUrl: 'https://l.example/', srcUrl: '', pageUrl: 'https://a.example/', frameUrl: '',
      mediaType: 'none', editable: true, checked: false, wasChecked: false, frameId: 0
    })
    expect(s.order[1]?.[4]).toEqual({ id: 3, url: 'seen' })
  })

  it('gives a child its parent, and a frame its id', () => {
    const s = setup()
    s.create(A, { id: 'p', title: 'p' })
    s.create(A, { id: 'c', title: 'c', parentId: 'p' })
    s.menu({ frame: { parent: {}, frameTreeNodeId: 9 } as never })[0].submenu.items[0].click()
    expect(s.order[1]?.[3]).toMatchObject({ parentMenuItemId: 'p', frameId: 9 })
  })

  it('is sent without a host hook, or when the hook throws', () => {
    const s = setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    s.create(A, { id: 'x', title: 'x' })
    delete (s.host as Partial<typeof s.host>).menuItemClicked
    s.menu()[0].click()
    s.host.menuItemClicked = () => { throw new Error('shell') }
    s.menu()[0].click()
    expect(s.order.map((o) => o[2])).toEqual(['contextMenus.onClicked', 'contextMenus.onClicked'])
  })

  it('does nothing for a gone tab or an unloaded extension', () => {
    const s = setup()
    s.create(A, { id: 'x', title: 'x' })
    const [item] = s.menu()
    s.tab.isDestroyed = () => true
    item.click()
    s.tab.isDestroyed = () => false
    s.session.extensions.getExtension = () => null
    item.click()
    expect(s.order).toEqual([])
  })

  it('turns a checkbox over and moves a radio choice, and reports both states', () => {
    const s = setup()
    s.create(A, { id: 'c', type: 'checkbox', title: 'c', checked: true })
    s.create(A, { id: 's', type: 'separator' })
    s.create(A, { id: 'r1', type: 'radio', title: 'r1' })
    s.create(A, { id: 'r2', type: 'radio', title: 'r2' })
    const items = (): any[] => s.menu()[0].submenu.items
    expect(items().map((i) => i.checked)).toEqual([true, undefined, true, false])
    items()[0].click()
    expect(s.order.at(-1)?.[3]).toMatchObject({ checked: false, wasChecked: true })
    items()[3].click()
    expect(s.order.at(-1)?.[3]).toMatchObject({ checked: true, wasChecked: false })
    expect(items().map((i) => i.checked)).toEqual([false, undefined, false, true])
    s.create(A, { id: 'r3', type: 'radio', title: 'r3', checked: true })
    expect(items().map((i) => i.checked)).toEqual([false, undefined, false, false, true])
  })
})
