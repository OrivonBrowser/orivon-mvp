import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeNode } from '../../../tests/fake-dom.js'
import type { IntegrationRow, PageContext, Snapshot } from '../types.js'
import { unavailableAccounts } from '../views/accounts.js'
import { NOT_AVAILABLE_HOW, NOT_AVAILABLE_WORDS } from '../wallet-words.js'

beforeEach(() => {
  vi.stubGlobal('document', {
    createElement: (tag: string) => new FakeNode(tag),
    createElementNS: (_ns: string, tag: string) => new FakeNode(tag),
    createTextNode: (text: string) => { const node = new FakeNode('#text'); node.text = text; return node }
  })
})
afterEach(() => { vi.unstubAllGlobals() })

const account = (over: Partial<IntegrationRow>): IntegrationRow => ({
  id: 'https://keys.example#main', key: 'account', type: 'account', name: 'Keys of mine', builtIn: false, site: 'keys.example', state: 'on', order: 0, isDefault: false,
  health: { status: 'working' }, privateWindows: false, note: 'Keys on this computer', ...over
})

const { site: _site, ...vault } = account({ id: 'builtin:vault', name: 'Saved passwords', builtIn: true, note: 'Saved passwords' })

const lead = (leftOut: readonly IntegrationRow[] | undefined, isPrivate = true): FakeNode | null => {
  const snapshot: Snapshot = { rows: [], groups: [], gaps: [], ...(leftOut === undefined ? {} : { leftOut }) }
  return unavailableAccounts({ snapshot, isPrivate } as unknown as PageContext) as unknown as FakeNode | null
}

describe('the Accounts a private window leaves out', () => {
  it('lists each one as not available there, with what it keeps and where it comes from, and says how to use it', () => {
    const shown = lead([account({}), vault])
    const rows = shown?.querySelectorAll('.irow') ?? []
    expect(rows.map((row) => row.querySelector('.row-name')?.textContent)).toEqual(['Keys of mine', 'Saved passwords'])
    expect(rows.map((row) => row.querySelector('.row-origin')?.textContent)).toEqual(['Keys on this computer · keys.example', 'Saved passwords · Built in'])
    expect(rows.map((row) => row.querySelector('.row-health')?.textContent)).toEqual([NOT_AVAILABLE_WORDS, NOT_AVAILABLE_WORDS])
    expect(shown?.querySelector('.unavailable-how')?.textContent).toBe(NOT_AVAILABLE_HOW)
  })

  it('draws the mark an installed Account carries beside its name, and the letter tile for one with none', () => {
    const url = 'data:image/png;base64,iVBORw0KGgo='
    const rows = lead([account({ iconUrl: url }), account({ id: 'https://plain.example#main', name: 'Plain' })])?.querySelectorAll('.irow') ?? []
    expect((rows[0]?.querySelector('.row-tile') as unknown as { src?: string }).src).toBe(url)
    expect(rows[1]?.querySelector('.row-tile')?.classes.has('service-mark')).toBe(false)
  })

  it('names nothing in a normal window or when the window leaves none out, and ignores a row that is not an Account', () => {
    expect(lead([account({})], false)).toBeNull()
    expect(lead(undefined)).toBeNull()
    expect(lead([account({ type: 'crypto' })])).toBeNull()
  })
})
