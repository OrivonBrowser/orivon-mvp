import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OrivonInternal } from '../../shared/bridge.js'
import type { PackageCard } from '../../integrations/types.js'
import { Node, installDocument } from '../../integrations/tests/fake-dom.js'
import type { Phase, PackageGuiState } from '../state.js'
import { PackageGuiView } from '../view.js'

// The built-in modules draw sections the package page does not need for its header: the view is read with none mounted.
vi.mock('../builtin.js', () => ({ drawsPageBeside: () => false, moduleFor: () => undefined, mountModule: () => () => {} }))

beforeEach(() => {
  installDocument()
  vi.stubGlobal('window', { addEventListener: () => {} })
})
afterEach(() => { vi.unstubAllGlobals() })

const ICON = 'data:image/png;base64,iVBORw0KGgo='
const ORIGIN = 'https://packet.example'

/** A package a packet adds: no bundled mark and no picture, so the mark it wears is the icon of one of its integrations. */
const packetCard = (name: string, title: string): PackageCard => ({
  name, title, builtIn: false, carried: true, origin: ORIGIN, site: 'packet.example', verified: true, hasGui: false,
  members: [{ type: 'network-node', name: `${title} node`, entry: `${ORIGIN}#node` }]
})

function headerOf (phase: Phase): Node {
  const root = new Node('div')
  const state = { name: 'orivon.x', phase, notDrawn: undefined, note: undefined, onChange: () => () => {}, open: async () => {} } as unknown as PackageGuiState
  new PackageGuiView(state, {} as OrivonInternal).mount(root as unknown as HTMLElement)
  return root.all('gui-head-row')[0] as Node
}

describe('the mark in the header of the package page', () => {
  it('is the icon main vetted for one of the package\'s integrations, for a package that names no mark or picture of its own (IPFS and Swarm)', () => {
    for (const [name, title] of [['orivon.ipfs', 'IPFS'], ['orivon.swarm', 'Swarm']] as const) {
      const [mark] = headerOf({ kind: 'installed', card: packetCard(name, title), icons: { [`${ORIGIN}#node`]: ICON } }).all('gui-mark')
      expect(mark?.src, title).toBe(ICON)
      expect(mark?.className, title).toContain('service-mark')
    }
  })

  it('is the package\'s own picture when its card carries one, before any integration\'s icon', () => {
    const picture = 'data:image/png;base64,AAAA'
    const [mark] = headerOf({ kind: 'installed', card: { ...packetCard('orivon.ipfs', 'IPFS'), picture }, icons: { [`${ORIGIN}#node`]: ICON } }).all('gui-mark')
    expect(mark?.src).toBe(picture)
  })

  it('is the letter tile of the name when no integration of the package has an icon', () => {
    const [mark] = headerOf({ kind: 'installed', card: packetCard('orivon.swarm', 'Swarm'), icons: {} }).all('gui-mark')
    expect(mark?.className).toContain('letter-tile')
    expect(mark?.textContent).toBe('S')
  })
})
