import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeNode } from '../../../tests/fake-dom.js'
import type { IntegrationGroup, IntegrationRow, PageContext } from '../types.js'
import { integrationRow } from '../views/row.js'

// There is no DOM under vitest: a document that builds elements and text is enough to see how a row words its status.
beforeEach(() => {
  vi.stubGlobal('document', {
    createElement: (tag: string) => new FakeNode(tag),
    createElementNS: (_ns: string, tag: string) => new FakeNode(tag),
    createTextNode: (text: string) => { const node = new FakeNode('#text'); node.text = text; return node }
  })
})
afterEach(() => { vi.unstubAllGlobals() })

const GROUP: IntegrationGroup = { type: 'network-node', key: 'ETH_NET_0_1_READONLY', kind: 'ordered', keepsDefault: false, heading: null, empty: false, servedBy: [], canGoBack: false, backWords: 'Back to built-in' }

const needing = (reason: string): IntegrationRow => ({
  id: 'node', key: GROUP.key, type: 'network-node', name: 'A node', builtIn: true, state: 'on', order: 0, isDefault: false, privateWindows: true,
  health: { status: 'needs-setup', reason }
})

const statusOf = (row: IntegrationRow): FakeNode => {
  const ctx = { snapshot: { rows: [row], groups: [], gaps: [] }, isPrivate: false } as unknown as PageContext
  const item = integrationRow(row, GROUP, [row], ctx) as unknown as FakeNode
  return item.querySelector('.row-health') as FakeNode
}

describe('the status of an Integrations row', () => {
  it('stays in its column while the words fit two lines of it', () => {
    const cell = statusOf(needing('no Ethereum node'))
    expect(cell.textContent).toBe('Needs setup: no Ethereum node')
    expect(cell.classes.has('long')).toBe(false)
  })

  it('takes a line of its own under the name once the reason is longer than the column holds, and says the reason in full', () => {
    const reason = 'it lacks the function ethfs_read of ETH_NET_0_1_READONLY, which Orivon added after it was built, so Orivon skips it for Ethereum node calls and nothing else answers them'
    const cell = statusOf(needing(reason))
    expect(cell.textContent).toBe(`Needs setup: ${reason}`)
    expect(cell.classes.has('long')).toBe(true)
  })

  it('counts the words a row Orivon turned off says as well', () => {
    const row: IntegrationRow = { ...needing('x'), builtIn: false, turnedOff: 'It sent addresses to a server that its manifest does not name, and was found to do so twice.' }
    expect(statusOf(row).classes.has('long')).toBe(true)
  })
})
