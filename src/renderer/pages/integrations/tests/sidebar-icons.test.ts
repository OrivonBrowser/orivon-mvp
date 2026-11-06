import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NAV_ICON } from '../../settings/nav.js'
import { SIDEBAR, TYPES } from '../registry.js'
import type { SidebarItem } from '../types.js'

// There is no DOM under vitest: a document that only builds elements is enough to see which glyph was drawn.
class FakeElement {
  readonly children: FakeElement[] = []
  readonly attributes = new Map<string, string>()
  readonly classes = new Set<string>()
  readonly classList = { add: (name: string): void => { this.classes.add(name) } }
  constructor (readonly tag: string) {}
  setAttribute (name: string, value: string): void { this.attributes.set(name, value) }
  append (...nodes: FakeElement[]): void { this.children.push(...nodes) }
}

beforeEach(() => { vi.stubGlobal('document', { createElementNS: (_ns: string, tag: string) => new FakeElement(tag) }) })
afterEach(() => { vi.unstubAllGlobals() })

const lines = SIDEBAR.filter((item): item is SidebarItem => item !== 'separator')
const drawn = (build: () => SVGSVGElement): FakeElement => build() as unknown as FakeElement
const shape = (el: FakeElement): string => JSON.stringify(el.children.map((child) => [child.tag, [...child.attributes.entries()]]))

describe('the icons of the Integrations sidebar', () => {
  it('gives every line an icon of its own, in the style of the other icons of these pages', () => {
    for (const line of lines) {
      const glyph = drawn(line.icon)
      expect(glyph.tag, line.id).toBe('svg')
      expect(glyph.classes.has('icon'), line.id).toBe(true)
      expect(glyph.attributes.get('aria-hidden'), line.id).toBe('true')
      expect(glyph.attributes.get('stroke'), line.id).toBe('currentColor')
      expect(glyph.attributes.get('viewBox'), line.id).toBe('0 0 24 24')
      expect(glyph.children.length, line.id).toBeGreaterThan(0)
    }
  })

  it('draws every line with a different glyph, so no two sections read alike', () => {
    const shapes = lines.map((line) => shape(drawn(line.icon)))
    expect(new Set(shapes).size).toBe(lines.length)
  })

  it('draws a new element at each call, so a redraw of the list never moves one glyph from line to line', () => {
    for (const line of lines) expect(line.icon(), line.id).not.toBe(line.icon())
  })

  it('has a line for each type the page lists, and Loading and Health beside them', () => {
    const ids = lines.map((line) => line.id)
    for (const info of TYPES) expect(ids, info.type).toContain(info.type)
    expect(ids).toEqual(expect.arrayContaining(['loading', 'health']))
  })

  it('marks Integrations in Settings with the network glyph, which is not the puzzle of Extensions', () => {
    const section = shape(drawn(NAV_ICON['integrations'] as () => SVGSVGElement))
    const extensions = lines.find((line) => line.id === 'extension') as SidebarItem
    expect(section).not.toBe(shape(drawn(extensions.icon)))
    expect(section).toBe(shape(drawn((lines.find((line) => line.id === 'network-node') as SidebarItem).icon)))
    for (const [id, build] of Object.entries(NAV_ICON)) {
      if (id !== 'integrations') expect(shape(drawn(build)), id).not.toBe(section)
    }
  })
})
