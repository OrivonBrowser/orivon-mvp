import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { gearIcon } from '../icons.js'

// There is no DOM under vitest: a document that only builds elements is enough to see which shapes were drawn.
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

describe('the mark of Settings', () => {
  const drawn = (): FakeElement => gearIcon() as unknown as FakeElement

  it('is a toothed cog: one outline with the teeth in its path, and a hub of radius 3 at the centre', () => {
    const shapes = drawn().children
    expect(shapes.map((shape) => shape.tag)).toEqual(['path', 'circle'])
    const [outline, hub] = shapes as [FakeElement, FakeElement]
    expect(outline.attributes.get('d')).toMatch(/^M12\.22 2h-\.44a2 2 0 0 0-2 2v\.18/)
    expect(outline.attributes.get('d')?.endsWith('V4a2 2 0 0 0-2-2z')).toBe(true)
    expect(['cx', 'cy', 'r'].map((name) => hub.attributes.get(name))).toEqual(['12', '12', '3'])
  })

  it('has no straight teeth left, which read as the rays of a sun', () => {
    expect(drawn().children.some((shape) => shape.tag === 'line')).toBe(false)
  })

  it('is an icon of the 24 by 24 outline set, sized by its class', () => {
    const cog = drawn()
    expect(cog.attributes.get('viewBox')).toBe('0 0 24 24')
    expect(cog.classes.has('icon')).toBe(true)
  })
})
