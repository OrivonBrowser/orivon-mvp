import { afterEach, describe, expect, it, vi } from 'vitest'
import { BodyHost, pageTitle } from '../settings/body-host.js'
import type { Section, SectionBody, SectionNav } from '../settings/model.js'
import { listedSections } from '../settings/sections/index.js'

class FakeContent {
  scrollTop = 40
  parentElement: { scrollTop: number } | null = { scrollTop: 0 }
  kids: unknown[] = []
  replaced = 0
  get firstChild (): unknown { return this.kids[0] ?? null }
  get lastChild (): unknown { return this.kids.at(-1) ?? null }
  replaceChildren (...nodes: unknown[]): void { this.kids = nodes; this.replaced += 1 }
}

afterEach(() => { vi.unstubAllGlobals() })

function setup (): { content: FakeContent, host: BodyHost, push: ReturnType<typeof vi.fn>, replace: ReturnType<typeof vi.fn>, bodyOf: (name: string) => Section, mounts: string[], unmounts: string[], order: string[], navs: Record<string, SectionNav> } {
  vi.stubGlobal('document', { createElement: () => ({}) })
  const content = new FakeContent()
  const push = vi.fn()
  const replace = vi.fn()
  const mounts: string[] = []
  const unmounts: string[] = []
  const order: string[] = []
  const navs: Record<string, SectionNav> = {}
  const bodyOf = (id: string): Section => {
    const body: SectionBody = (_host, nav) => { mounts.push(id); order.push(`mount ${id}`); navs[id] = nav; return () => { unmounts.push(id); order.push(`unmount ${id}`) } }
    return { id, title: id, rows: [], body }
  }
  return { content, host: new BodyHost(content as unknown as HTMLElement, { push, replace }), push, replace, bodyOf, mounts, unmounts, order, navs }
}

const PLAIN: Section = { id: 'plain', title: 'Plain', rows: [] }

describe('a section body', () => {
  it('is drawn once, into one element, and a redraw leaves that element on the page alone', () => {
    const { content, host, bodyOf, mounts } = setup()
    const places = bodyOf('places')
    expect(host.show(places)).toBe(true)
    const element = content.kids[0]
    expect(content.kids).toHaveLength(1)
    host.show(places)
    host.show(places)
    expect(mounts).toEqual(['places'])
    expect(content.kids[0]).toBe(element)
    expect(content.replaced).toBe(1)
  })

  it('is on the page when its first draw runs', () => {
    const { content, host } = setup()
    let attached: boolean | null = null
    const body: SectionBody = (element) => { attached = content.kids[0] === element; return () => {} }
    host.show({ id: 'early', title: 'Early', rows: [], body })
    expect(attached).toBe(true)
  })

  it('comes back as the same element when a search covered it, without being drawn again', () => {
    const { content, host, bodyOf, mounts, unmounts } = setup()
    const places = bodyOf('places')
    host.show(places)
    const element = content.kids[0]
    content.replaceChildren({ results: true })
    host.show(places)
    expect(content.kids).toEqual([element])
    expect(mounts).toEqual(['places'])
    expect(unmounts).toEqual([])
  })

  it('is undone when the person leaves, and drawn afresh when they come back', () => {
    const { content, host, bodyOf, mounts, unmounts } = setup()
    const places = bodyOf('places')
    host.show(places)
    const first = content.kids[0]
    expect(host.show(PLAIN)).toBe(false)
    expect(unmounts).toEqual(['places'])
    host.show(places)
    expect(mounts).toEqual(['places', 'places'])
    expect(content.kids[0]).not.toBe(first)
  })

  it('is undone before the body of another section is drawn', () => {
    const { host, bodyOf, order } = setup()
    host.show(bodyOf('one'))
    host.show(bodyOf('two'))
    expect(order).toEqual(['mount one', 'unmount one', 'mount two'])
  })

  it('is not kept when drawing it failed', () => {
    const { host, content } = setup()
    const broken: Section = { id: 'broken', title: 'Broken', rows: [], body: () => { throw new Error('no') } }
    expect(() => host.show(broken)).toThrow('no')
    expect(content.kids).toEqual([])
    expect(() => host.show(broken)).toThrow('no')
  })
})

describe('the places of a section body', () => {
  it('starts at the rest of the address the page arrived with', () => {
    const { host, bodyOf, navs } = setup()
    const places = bodyOf('places')
    host.arrive(places, '/type/dashboard?id=a#h')
    host.show(places)
    expect(navs['places']?.rest()).toBe('/type/dashboard?id=a#h')
  })

  it('writes the rest it is given after the section, with the query and hash as they are', () => {
    const { host, bodyOf, navs, push, replace } = setup()
    const places = bodyOf('places')
    host.arrive(places, '')
    host.show(places)
    navs['places']?.go('/type/node?id=a%2Fb#sc-1')
    expect(push).toHaveBeenCalledWith('/places/type/node?id=a%2Fb#sc-1')
    navs['places']?.replace('?only=query')
    expect(replace).toHaveBeenCalledWith('/places?only=query')
    navs['places']?.go('type/x')
    expect(push).toHaveBeenLastCalledWith('/places/type/x')
    expect(navs['places']?.rest()).toBe('/type/x')
  })

  it('adds no history entry for the place it is already at', () => {
    const { host, bodyOf, navs, push, replace } = setup()
    const places = bodyOf('places')
    host.arrive(places, '/a')
    host.show(places)
    navs['places']?.go('/a')
    navs['places']?.replace('/a')
    expect(push).not.toHaveBeenCalled()
    expect(replace).not.toHaveBeenCalled()
  })

  it('tells the body when something else moved the address, and not when it did', () => {
    const { host, bodyOf, navs } = setup()
    const places = bodyOf('places')
    host.arrive(places, '/a')
    host.show(places)
    const heard = vi.fn()
    const stop = navs['places']?.onRest(heard)
    navs['places']?.go('/b')
    navs['places']?.replace('/c')
    expect(heard).not.toHaveBeenCalled()
    host.arrive(places, '/b?back')
    expect(heard).toHaveBeenCalledExactlyOnceWith('/b?back')
    expect(navs['places']?.rest()).toBe('/b?back')
    host.arrive(places, '/b?back')
    expect(heard).toHaveBeenCalledOnce()
    stop?.()
    host.arrive(places, '')
    expect(heard).toHaveBeenCalledOnce()
  })

  it('does not tell a body of an address in another section, and starts the next visit from the address', () => {
    const { host, bodyOf, navs } = setup()
    const places = bodyOf('places')
    host.arrive(places, '/a')
    host.show(places)
    const heard = vi.fn()
    navs['places']?.onRest(heard)
    host.arrive(PLAIN, '/ignored')
    expect(heard).not.toHaveBeenCalled()
    host.show(PLAIN)
    host.arrive(places, '/z')
    host.show(places)
    expect(navs['places']?.rest()).toBe('/z')
  })

  it('cannot move the address once the person has left the section', () => {
    const { host, bodyOf, navs, push, replace, content } = setup()
    const places = bodyOf('places')
    host.arrive(places, '')
    host.show(places)
    const old = navs['places']
    host.arrive(PLAIN, '')
    host.show(PLAIN)
    old?.go('/late')
    old?.replace('/late')
    old?.scrollToTop()
    expect(push).not.toHaveBeenCalled()
    expect(replace).not.toHaveBeenCalled()
    expect(content.scrollTop).toBe(40)
  })

  it('scrolls the content to the top, never the window', () => {
    const scrollTo = vi.fn()
    vi.stubGlobal('window', { scrollTo })
    const { host, bodyOf, navs, content } = setup()
    const places = bodyOf('places')
    host.show(places)
    navs['places']?.scrollToTop()
    expect(content.scrollTop).toBe(0)
    expect(scrollTo).not.toHaveBeenCalled()
  })

  it('scrolls the frame to the top when the frame is what scrolls, in a narrow window', () => {
    const { host, bodyOf, navs, content } = setup()
    content.scrollTop = 0
    content.parentElement = { scrollTop: 90 }
    host.show(bodyOf('places'))
    navs['places']?.scrollToTop()
    expect(content.parentElement.scrollTop).toBe(0)
  })

  it('shows another section of Settings through the page, and not once its own section is left', () => {
    const shown: Array<[string, string]> = []
    const { content, bodyOf, navs } = setup()
    const host = new BodyHost(content as unknown as HTMLElement, { push: () => {}, replace: () => {} }, () => {}, (id, rest) => { shown.push([id, rest]) })
    host.show(bodyOf('places'))
    const nav = navs['places']
    nav?.showSection('shortcuts')
    nav?.showSection('web3', '/loading')
    host.show(PLAIN)
    nav?.showSection('late')
    expect(shown).toEqual([['shortcuts', ''], ['web3', '/loading']])
  })
})

describe('the attention dot of a section body', () => {
  it('is off until the body says something needs the person, and what it said last after', () => {
    const { host, bodyOf, navs } = setup()
    const places = bodyOf('places')
    expect(host.needsAttention(places)).toBe(false)
    host.show(places)
    expect(host.needsAttention(places)).toBe(false)
    navs['places']?.attention(true)
    expect(host.needsAttention(places)).toBe(true)
    navs['places']?.attention(false)
    expect(host.needsAttention(places)).toBe(false)
  })

  it('tells the page to draw the sidebar again when the answer changes, and not when it repeats', () => {
    const { content, bodyOf, navs } = setup()
    const told = vi.fn()
    const host = new BodyHost(content as unknown as HTMLElement, { push: vi.fn(), replace: vi.fn() }, told)
    host.show(bodyOf('places'))
    navs['places']?.attention(false)
    navs['places']?.attention(true)
    navs['places']?.attention(true)
    navs['places']?.attention(false)
    expect(told).toHaveBeenCalledTimes(2)
  })

  it('belongs to the section on show: another section has none, and a body that was left cannot give any', () => {
    const { host, bodyOf, navs } = setup()
    const places = bodyOf('places')
    host.show(places)
    const old = navs['places']
    old?.attention(true)
    expect(host.needsAttention(bodyOf('other'))).toBe(false)
    host.show(PLAIN)
    expect(host.needsAttention(places)).toBe(false)
    old?.attention(true)
    expect(host.needsAttention(places)).toBe(false)
  })
})

describe('the attention dot of a section that watches itself', () => {
  it('is what the watch said while the section is not open, and the sidebar is drawn again when it changes', () => {
    const { content, bodyOf } = setup()
    const told = vi.fn()
    const host = new BodyHost(content as unknown as HTMLElement, { push: vi.fn(), replace: vi.fn() }, told)
    const places = bodyOf('places')
    expect(host.needsAttention(places)).toBe(false)
    host.watch(places, true)
    expect(host.needsAttention(places)).toBe(true)
    host.watch(places, true)
    expect(told).toHaveBeenCalledTimes(1)
    host.watch(places, false)
    expect(host.needsAttention(places)).toBe(false)
    expect(told).toHaveBeenCalledTimes(2)
  })

  it('is kept apart for each section, and never given to a section that has no watch', () => {
    const { host, bodyOf } = setup()
    host.watch(bodyOf('places'), true)
    expect(host.needsAttention(bodyOf('places'))).toBe(true)
    expect(host.needsAttention(bodyOf('other'))).toBe(false)
    expect(host.needsAttention(PLAIN)).toBe(false)
  })

  it('starts a visit with what the watch said, so the dot does not go out while the body reads its first answer', () => {
    const { host, bodyOf } = setup()
    const places = bodyOf('places')
    host.watch(places, true)
    host.show(places)
    expect(host.needsAttention(places)).toBe(true)
  })

  it('gives way to the body while it is on show, and keeps what the body last said when the person leaves', () => {
    const { content, bodyOf, navs } = setup()
    const told = vi.fn()
    const host = new BodyHost(content as unknown as HTMLElement, { push: vi.fn(), replace: vi.fn() }, told)
    const places: Section = { ...bodyOf('places'), watchAttention: () => {} }
    host.watch(places, true)
    host.show(places)
    told.mockClear()
    navs['places']?.attention(false)
    expect(host.needsAttention(places)).toBe(false)
    host.watch(places, false)
    host.watch(places, true)
    expect(host.needsAttention(places)).toBe(false)
    expect(told).toHaveBeenCalledTimes(1)
    host.show(PLAIN)
    expect(host.needsAttention(places)).toBe(false)
    navs['places']?.attention(true)
    expect(host.needsAttention(places)).toBe(false)
  })

  it('carries a body\'s last answer over when it is left, and the watch speaks from then on', () => {
    const { content, bodyOf, navs } = setup()
    const host = new BodyHost(content as unknown as HTMLElement, { push: vi.fn(), replace: vi.fn() })
    const places: Section = { ...bodyOf('places'), watchAttention: () => {} }
    host.show(places)
    navs['places']?.attention(true)
    host.show(PLAIN)
    expect(host.needsAttention(places)).toBe(true)
    host.watch(places, false)
    expect(host.needsAttention(places)).toBe(false)
  })

  it('gives a section with no watch no dot once its body is left', () => {
    const { content, bodyOf, navs } = setup()
    const host = new BodyHost(content as unknown as HTMLElement, { push: vi.fn(), replace: vi.fn() })
    const places = bodyOf('places')
    host.show(places)
    navs['places']?.attention(true)
    expect(host.needsAttention(places)).toBe(true)
    host.show(PLAIN)
    expect(host.needsAttention(places)).toBe(false)
  })

  it('says whether the body of a section is on show', () => {
    const { host, bodyOf } = setup()
    const places = bodyOf('places')
    expect(host.shows(places)).toBe(false)
    host.show(places)
    expect(host.shows(places)).toBe(true)
    host.show(PLAIN)
    expect(host.shows(places)).toBe(false)
  })
})

describe('the page title', () => {
  it('follows a section with a body, and is Settings for any other or while a search shows', () => {
    const body: Section = { id: 'places', title: 'Places', rows: [], body: () => () => {} }
    expect(pageTitle(body, false)).toBe('Places')
    expect(pageTitle(body, true)).toBe('Settings')
    expect(pageTitle(PLAIN, false)).toBe('Settings')
  })
})

describe('the sections listed', () => {
  it('keeps a section with a body and no rows, and drops one with neither', () => {
    const body: Section = { id: 'places', title: 'Places', rows: [], body: () => () => {} }
    const withRows: Section = { id: 'rows', title: 'Rows', rows: [{ id: 'r', label: 'R', control: { type: 'info', text: () => '' } }] }
    expect(listedSections([PLAIN, body, withRows])).toEqual([body, withRows])
  })
})
