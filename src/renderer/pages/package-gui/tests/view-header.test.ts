import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OrivonInternal } from '../../shared/bridge.js'
import type { PackageCard } from '../../integrations/types.js'
import { installDocument, Node } from '../../integrations/tests/fake-dom.js'
import { PackageGuiState } from '../state.js'
import { PackageGuiView } from '../view.js'

beforeEach(() => {
  installDocument()
  vi.stubGlobal('window', { addEventListener: () => {} })
})
afterEach(() => { vi.unstubAllGlobals() })

const base: PackageCard = { name: 'orivon.ipfs', title: 'IPFS', builtIn: false, origin: 'https://ipfs.orivon.eth', site: 'ipfs.orivon.eth', verified: true, members: [], hasGui: false }

/** The package page over a main that says `card` is what `orivon.ipfs` names; the header it draws. */
async function headerOf (card: PackageCard): Promise<Node> {
  const bridge: OrivonInternal = { page: 'package-gui', request: async () => ({ ok: true, state: 'installed', package: card }), onEvent: () => () => {}, platform: 'linux' }
  const state = new PackageGuiState(bridge, `/GUI/${card.name}`)
  const root = new Node('div')
  new PackageGuiView(state, bridge).mount(root as unknown as HTMLElement)
  await state.start()
  const header = root.nodes().find((node) => node.tag === 'header')
  if (header === undefined) throw new Error('the page drew no header')
  return header
}

describe('where the package page\'s header says a package comes from', () => {
  it('is "Built in" for a package the build carries, though a site offers it and its name is the site\'s own, with no verified mark', async () => {
    const header = await headerOf({ ...base, carried: true })
    expect(header.all('gui-origin')[0]?.text()).toBe('Built in')
    expect(header.all('gui-verified')).toHaveLength(0)
  })

  it('is "Built in" for a package of the browser\'s own table', async () => {
    const header = await headerOf({ ...base, builtIn: true, verified: false })
    expect(header.all('gui-origin')[0]?.text()).toBe('Built in')
  })

  it('is the site, and the verified mark for a name that is the site\'s own, for any other package', async () => {
    const header = await headerOf({ ...base, name: 'com.example.app', title: 'App', origin: 'https://app.example', site: 'app.example' })
    expect(header.all('gui-origin')[0]?.text()).toBe('From app.example')
    expect(header.all('gui-verified')).toHaveLength(1)
  })
})
