import { describe, expect, it, vi } from 'vitest'

// An extension's menu entries are its own: an id or a parentId names no other extension's, and one extension's
// entries never change another's.
vi.mock('electron', () => ({
  Menu: class { items: unknown[] = []; append (item: unknown): void { this.items.push(item) } },
  MenuItem: class { constructor (options: object) { Object.assign(this, options) } },
  nativeImage: {}
}))
vi.mock('../../../../vendor/electron-chrome-extensions/src/browser/api/common.js', () => ({ getIconImage: () => undefined, matchesPattern: () => true }))

const { ContextMenusAPI } = await import('../../../../vendor/electron-chrome-extensions/src/browser/api/context-menus.js')

const A = 'a'.repeat(32)
const B = 'b'.repeat(32)

function setup (): { create: (id: string, props: object) => void, menu: () => any[] } {
  const session: any = { extensions: { on: vi.fn(), getExtension: (id: string) => ({ id, name: id }) } }
  const api: any = new ContextMenusAPI({ router: { apiHandler: () => vi.fn() }, session, store: {} } as never)
  return {
    create: (id, props) => { api.create({ extension: { id } }, props) },
    menu: () => api.buildMenuItemsForParams({ session }, { pageURL: 'https://a.example/', frameURL: '', linkURL: '', srcURL: '', selectionText: '', mediaType: 'none' })
  }
}

const labels = (items: any[]): unknown[] => items.map((item) => item.submenu === undefined ? item.label : [item.label, labels(item.submenu.items)])

describe('context-menu entries of two extensions', () => {
  it('keep their own under the same id', () => {
    const { create, menu } = setup()
    create(A, { id: '1', title: 'first' })
    create(B, { id: '1', title: 'second' })
    expect(labels(menu())).toEqual(['first', 'second'])
  })

  it("take no entry under another extension's group or item", () => {
    const { create, menu } = setup()
    create(A, { id: 'x', title: 'one' })
    create(A, { id: 'y', title: 'two' })
    create(B, { id: 'z', title: 'inside', parentId: 'x' })
    create(B, { id: 'w', title: 'grouped', parentId: `group${A}` })
    expect(labels(menu())).toEqual([[A, ['one', 'two']]])
  })

  it('keep nesting under their own, a numbered parent included', () => {
    const { create, menu } = setup()
    create(A, { id: 1, title: 'parent' })
    create(A, { id: 2, title: 'child', parentId: 1 })
    expect(labels(menu())).toEqual([['parent', ['child']]])
  })

  it('are not lost to an entry of an unknown type', () => {
    const { create, menu } = setup()
    create(A, { id: 'x', title: 'kept' })
    create(B, { id: 'y', title: 'bad', type: 'nonsense' })
    create(B, { id: A, title: 'named like an extension' })
    expect(labels(menu())).toEqual(['kept', 'named like an extension'])
  })
})
