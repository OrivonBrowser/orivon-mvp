// A declaration offered from a page served under a name is refused when it answers a code that a resolver of that name's namespace cannot do without: the page could
// not be loaded before the resolver had read its own name. Which resolvers there are is read from the registry's rows and from what is installed in the same step, by the
// codes they use, so the namespace and the code of every case below are made up: none is known to the check.
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { cycleRefusal } from '../cycle-check.js'
import { builtIn, installed, nodeDeclaration, resolverDeclaration, seeded } from './support.js'
import { withUses } from './plan-support.js'

const node = (id: string, ...codes: string[]): Integration => nodeDeclaration(id, codes)
const resolverRow = (namespace: string, ...needs: string[]) =>
  builtIn(`res${namespace.slice(1)}`, 'name-resolution', namespace, { uses: needs.map((code) => ({ code })) })

describe('a declaration offered from a page served under a name', () => {
  const rows = seeded(resolverRow('.zed', 'ZED_NET_0_1'))

  it('is refused when it answers what a resolver of the name\'s namespace needs, naming the declaration, the resolver and the name', () => {
    const refusal = cycleRefusal(node('chain', 'ZED_NET_0_1'), 'https://my.zed', rows, [])
    expect(refusal?.code).toBe('cycle')
    expect(refusal?.words).toContain('CHAIN')
    expect(refusal?.words).toContain('RESZED')
    expect(refusal?.words).toContain('my.zed')
  })

  it('reads the namespace from the last label of the host, in whatever case the page is addressed', () => {
    expect(cycleRefusal(node('chain', 'ZED_NET_0_1'), 'https://www.Shop.ZED', rows, [])?.code).toBe('cycle')
    expect(cycleRefusal(node('chain', 'ZED_NET_0_1'), 'http://my.zed:8080', rows, [])?.code).toBe('cycle')
  })

  it('is let in from a name of another namespace, from an address no resolver reads, and for a code no resolver needs', () => {
    expect(cycleRefusal(node('chain', 'ZED_NET_0_1'), 'https://my.other', rows, [])).toBeNull()
    expect(cycleRefusal(node('chain', 'ZED_NET_0_1'), 'https://site.example', rows, [])).toBeNull()
    expect(cycleRefusal(node('chain', 'ZED_NET_0_1'), 'https://localhost', rows, [])).toBeNull()
    expect(cycleRefusal(node('chain', 'ZED_NET_0_1'), 'ipfs://bafy', rows, [])).toBeNull()
    expect(cycleRefusal(node('chain', 'OTHER_NET_0_1'), 'https://my.zed', rows, [])).toBeNull()
    expect(cycleRefusal(node('chain', 'ZED_NET_0_1'), 'not an origin', rows, [])).toBeNull()
  })

  it('is let in from a namespace with no resolver in the registry, and by a declaration that answers nothing', () => {
    expect(cycleRefusal(node('chain', 'ZED_NET_0_1'), 'https://my.zed', [], [])).toBeNull()
    expect(cycleRefusal({ type: 'search', id: 's', name: 'S', url: 'https://s.example/?q=%s' }, 'https://my.zed', rows, [])).toBeNull()
  })

  it('does not count a code the resolver can do without, and counts one an installed resolver cannot', () => {
    const optional = seeded(builtIn('maybe', 'name-resolution', '.zed', { uses: [{ code: 'ZED_NET_0_1', optional: true }] }))
    expect(cycleRefusal(node('chain', 'ZED_NET_0_1'), 'https://my.zed', optional, [])).toBeNull()
    const declaration = withUses(resolverDeclaration('inst', ['.zed']), 'ZED_NET_0_1')
    const entries = seeded(installed(declaration, '.zed', 'https://resolver.example'))
    expect(cycleRefusal(node('chain', 'ZED_NET_0_1'), 'https://my.zed', entries, [])?.words).toContain('INST')
  })

  it('is let in as the newer version of one that is held and answers the code already, and refused when the held one did not answer it', () => {
    const chain = node('chain', 'ZED_NET_0_1')
    const held = (declaration: Integration, key: string, origin = 'https://my.zed') => [...rows, ...seeded(installed(declaration, key, origin))]
    expect(cycleRefusal({ ...chain, name: 'Newer chain' }, 'https://my.zed', held(chain, 'ZED_NET_0_1'), [])).toBeNull()
    expect(cycleRefusal(chain, 'https://my.zed', held(node('chain', 'OTHER_NET_0_1'), 'OTHER_NET_0_1'), [])?.code).toBe('cycle')
    expect(cycleRefusal(chain, 'https://my.zed', held(node('other', 'ZED_NET_0_1'), 'ZED_NET_0_1'), [])?.code).toBe('cycle')
    expect(cycleRefusal(chain, 'https://my.zed', held(chain, 'ZED_NET_0_1', 'https://another.zed'), [])?.code).toBe('cycle')
  })

  it('counts the resolvers installed in the same step, and a row of the same id only as the declaration replaces it', () => {
    const joined = withUses(resolverDeclaration('joined', ['.zed']), 'ZED_NET_0_1')
    const chain = node('chain', 'ZED_NET_0_1')
    expect(cycleRefusal(chain, 'https://my.zed', [], [joined])?.words).toContain('JOINED')
    const entries = seeded(installed(joined, '.zed', 'https://my.zed'))
    const replaced = resolverDeclaration('joined', ['.zed'])
    expect(cycleRefusal(chain, 'https://my.zed', entries, [replaced])).toBeNull()
  })

  it('names a cycle through the registry\'s rows when no resolver is read from the page\'s name', () => {
    const entries = seeded(installed(withUses(node('ring', 'B_NET_0_1'), 'A_NET_0_1'), 'B_NET_0_1'))
    expect(cycleRefusal(withUses(node('start', 'A_NET_0_1'), 'B_NET_0_1'), 'https://site.example', entries, [])?.code).toBe('cycle')
  })
})
