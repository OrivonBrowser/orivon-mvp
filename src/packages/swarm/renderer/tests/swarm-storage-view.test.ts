import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeNode } from '../../../../renderer/tests/fake-dom.js'
import { PLAIN_KEY_WORDS, renderBatches } from '../swarm-storage-view.js'
import type { PageStorageView } from '../../main/swarm-storage-domain.js'
import type { SettingsState } from '../../../../renderer/pages/settings/state.js'

// There is no DOM under vitest: a document that builds elements and text is enough to see what the section is made of.
beforeEach(() => {
  vi.stubGlobal('document', {
    createElement: (tag: string) => new FakeNode(tag),
    createTextNode: (text: string) => { const node = new FakeNode('#text'); node.text = text; return node }
  })
})
afterEach(() => { vi.unstubAllGlobals() })

const VIEW: PageStorageView = { node: 'ready', batches: [], uploads: [] }

function drawn (view: PageStorageView | null): FakeNode {
  const part = { view, earlierWalletLeft: false, shown: () => {}, refresh: async () => {} }
  const state = { part: () => part } as unknown as SettingsState
  return renderBatches(state) as unknown as FakeNode
}

const lines = (root: FakeNode, className: string): string[] => root.kids.filter((kid) => kid.classes.has(className)).map((kid) => kid.textContent)

describe('the node\'s section of the Swarm package page', () => {
  it('says how many peers the node has once it reports them, after its state', () => {
    const root = drawn({ ...VIEW, peers: 8 })
    expect(lines(root, 'storage-node')).toEqual(['The Swarm node is running.'])
    expect(lines(root, 'storage-peers')).toEqual(['Peers: 8'])
    expect(root.kids.findIndex((kid) => kid.classes.has('storage-peers'))).toBe(root.kids.findIndex((kid) => kid.classes.has('storage-node')) + 1)
  })

  it('counts a node with no peer yet as zero, and says nothing of peers for a node that reports none', () => {
    expect(lines(drawn({ ...VIEW, node: 'starting', peers: 0 }), 'storage-peers')).toEqual(['Peers: 0'])
    expect(lines(drawn({ ...VIEW, node: 'off' }), 'storage-peers')).toEqual([])
  })

  it('says a key of an earlier version is still kept unprotected, in the words the node\'s card used, whatever the node\'s state', () => {
    expect(PLAIN_KEY_WORDS).toBe('A key from an earlier version is still kept unprotected on this computer until Orivon can seal it with the system\'s secret store.')
    for (const node of ['off', 'starting', 'ready', 'failed'] as const) {
      expect(lines(drawn({ ...VIEW, node, plainKeyLeft: true }), 'storage-key-note'), node).toEqual([PLAIN_KEY_WORDS])
    }
  })

  it('has no key note when no plain key is left', () => {
    expect(lines(drawn(VIEW), 'storage-key-note')).toEqual([])
  })

  it('shows only that it is checking before main has answered', () => {
    expect(drawn(null).textContent).toBe('Checking…')
  })
})
