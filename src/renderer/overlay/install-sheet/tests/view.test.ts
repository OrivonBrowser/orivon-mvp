import { describe, expect, it } from 'vitest'
import type { SheetView } from '../../../../main/page-install/sheet-view.js'
import { isSheetView } from '../view.js'

const VIEW: SheetView = {
  mode: 'add',
  title: 'Add "X" to Orivon?',
  name: 'X',
  picture: undefined,
  byline: 'https://store.example',
  verified: true,
  badge: undefined,
  packageLine: 'Package a.b.c · version 1 · 2 integrations',
  change: undefined,
  heading: 'It can:',
  rows: [{ kind: 'type', type: 'search', names: ['Site search'] }, { kind: 'grant', icon: 'code-network', words: 'Reach a site', detail: undefined, risk: 'medium' }],
  nothingNew: false,
  note: undefined,
  losses: [],
  facts: [],
  askedBy: 'Asked by https://store.example',
  hashLine: 'The package matches the hash the page gave: sha256:abcdef…012345',
  button: 'Add',
  risky: false,
  twice: undefined,
  guardMs: 500
}

describe('the view the install sheet accepts', () => {
  it('is what main builds, with or without its optional parts', () => {
    expect(isSheetView(VIEW)).toBe(true)
    expect(isSheetView({ ...VIEW, mode: 'update', button: 'Update', change: '1 -> 2', note: 'a note', picture: 'data:image/png;base64,AAAA', badge: { level: 3, by: 'Attila' } })).toBe(true)
  })

  it('is nothing a half-made view could be', () => {
    for (const bad of [undefined, null, 'view', 3, [], {}, { ...VIEW, mode: 'other' }, { ...VIEW, button: 'Yes' }, { ...VIEW, title: 1 }, { ...VIEW, guardMs: '500' }, { ...VIEW, rows: 'none' }, { ...VIEW, verified: 'yes' }, { ...VIEW, note: 4 }]) {
      expect(isSheetView(bad), JSON.stringify(bad)).toBe(false)
    }
  })

  it('refuses a row of a kind, a glyph, a type or a risk it cannot draw', () => {
    const rows = (row: unknown): unknown => ({ ...VIEW, rows: [row] })
    for (const row of [null, {}, { kind: 'other' }, { kind: 'type', type: 'nonsense', names: [] }, { kind: 'type', type: 'search', names: [1] }, { kind: 'grant', icon: 'x', words: 'w', risk: 'low' }, { kind: 'grant', icon: 'code-network', words: 'w', risk: 'extreme' }, { kind: 'grant', icon: 'code-network', words: 3, risk: 'low' }, { kind: 'grant', icon: 'code-network', words: 'w', detail: 3, risk: 'low' }]) {
      expect(isSheetView(rows(row)), JSON.stringify(row)).toBe(false)
    }
  })
})
