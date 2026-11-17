import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { grantIcon, isGrantIconKind } from '../grant-icons.js'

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

const drawn = (kind: Parameters<typeof grantIcon>[0]): FakeElement => grantIcon(kind) as unknown as FakeElement

describe('the icons of a code-grant question', () => {
  it('knows the three ids main sends, and none it does not send', () => {
    for (const id of ['code-network', 'code-score', 'code-storage']) expect(isGrantIconKind(id)).toBe(true)
    expect(isGrantIconKind('code-weather')).toBe(false)
    expect(isGrantIconKind('')).toBe(false)
  })

  it('draws each as its own glyph, in the grant-icon style, with something in it', () => {
    const glyphs = ['code-network', 'code-score', 'code-storage'].map((id) => drawn(id as 'code-network'))
    for (const glyph of glyphs) {
      expect(glyph.classes.has('grant-icon')).toBe(true)
      expect(glyph.attributes.get('aria-hidden')).toBe('true')
      expect(glyph.children.length).toBeGreaterThan(0)
    }
    const signatures = glyphs.map((glyph) => glyph.children.map((child) => `${child.tag}:${child.attributes.get('d') ?? ''}`).join('|'))
    expect(new Set(signatures).size).toBe(3)
  })
})

describe('the icons of an integration\'s grants', () => {
  it('knows the two glyphs only an integration needs, and draws each as a glyph of its own', () => {
    for (const id of ['grant-background', 'grant-names']) expect(isGrantIconKind(id)).toBe(true)
    const glyphs = ['grant-background', 'grant-names'].map((id) => drawn(id as 'grant-names'))
    for (const glyph of glyphs) {
      expect(glyph.classes.has('grant-icon')).toBe(true)
      expect(glyph.children.length).toBeGreaterThan(0)
    }
    expect(new Set(glyphs.map((glyph) => glyph.children.map((child) => `${child.tag}:${child.attributes.get('d') ?? ''}`).join('|'))).size).toBe(2)
  })
})
