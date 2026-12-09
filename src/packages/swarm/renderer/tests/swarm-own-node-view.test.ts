import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeNode } from '../../../../renderer/tests/fake-dom.js'
import { SwarmOwnNodePart } from '../swarm-own-node-part.js'
import { renderOwnNode } from '../swarm-own-node-view.js'
import type { OrivonInternal } from '../../../../renderer/pages/shared/bridge.js'
import type { SettingsState } from '../../../../renderer/pages/settings/state.js'

// There is no DOM under vitest: a document that builds elements and text is enough to type into the two boxes.
beforeEach(() => {
  vi.stubGlobal('document', {
    createElement: (tag: string) => new FakeNode(tag),
    createTextNode: (text: string) => { const node = new FakeNode('#text'); node.text = text; return node }
  })
})
afterEach(() => { vi.unstubAllGlobals() })

const EMPTY = { chosen: 'builtin', named: false, url: undefined, shown: undefined, road: undefined, tokenKept: false, tokenLasts: false, checking: false, words: 'No node of yours is named.' }

function find (root: FakeNode, id: string): FakeNode {
  const found = [root, ...root.kids].flatMap((node): FakeNode[] => [node, ...node.kids.flatMap((kid) => [kid, ...kid.kids])]).find((node) => (node as unknown as { id?: string }).id === id)
  if (found === undefined) throw new Error(`no element ${id}`)
  return found
}

describe('the own-node boxes of the Swarm package page', () => {
  it('empties the token box when another address is typed, so the box shows what the part holds', async () => {
    const request = vi.fn(async () => EMPTY)
    const part = new SwarmOwnNodePart({ request } as unknown as OrivonInternal, () => {})
    await part.load()
    const root = renderOwnNode({ part: () => part } as unknown as SettingsState) as unknown as FakeNode
    const address = find(root, 'own-node-address')
    const token = find(root, 'own-node-token')

    address.value = 'http://192.168.1.20:1633'
    address.fire('input')
    token.value = 'tok-9f2c7a1e5b3d'
    token.fire('input')
    expect(part.holdsToken()).toBe(true)
    address.value = 'http://192.168.1.20:1633'
    address.fire('input')
    expect(token.value).toBe('tok-9f2c7a1e5b3d')

    address.value = 'http://192.168.1.21:1633'
    address.fire('input')
    expect(part.holdsToken()).toBe(false)
    expect(token.value).toBe('')
  })
})
