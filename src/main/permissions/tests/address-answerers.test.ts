import { describe, expect, it } from 'vitest'
import { UNNAMED_NODES, UNNAMED_NODES_ROW, addressAnswerersFor, addressAnswerersOf, addressProvedByOf, readsThroughNodeFor, readsThroughNodeVia, unprovenAnswerFor, unprovenAnswerOf, usesChainNode } from '../address-answerers.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { FORGOTTEN_NODE } from '../../verifier/name-evidence.js'
import type { AddressAnswererDeps } from '../address-answerers.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import type { DecisionRoute } from '../../../protocols/name-router.js'

const ROW = 'https://resolver.example#names'
const OTHER = 'https://other.example#names'

function deps (over: Partial<AddressAnswererDeps> = {}): { deps: AddressAnswererDeps, asked: { host: string, route: DecisionRoute }[] } {
  const asked: { host: string, route: DecisionRoute }[] = []
  return {
    asked,
    deps: {
      answerOf: (host, route) => { asked.push({ host, route }); return { decision: 'address', rows: [ROW] } },
      onIntegrationPath: () => true,
      entries: () => [{ id: ROW, name: 'Web2 names' }, { id: OTHER, name: 'Other names' }],
      askRouteOf: () => ({ route: undefined }),
      profileFor: () => undefined,
      isApp: () => false,
      choiceOfContents: () => undefined,
      shownAnswer: () => undefined,
      ...over
    }
  }
}

describe('addressAnswerersOf', () => {
  it('names each row that answered the host, by the name the person reads it under', () => {
    const { deps: d } = deps({ answerOf: () => ({ decision: 'address', rows: [ROW, OTHER] }) })
    expect(addressAnswerersOf(d)('https://www.example-web2.test')).toEqual([{ row: ROW, name: 'Web2 names' }, { row: OTHER, name: 'Other names' }])
  })

  it('asks the router for the host alone, on the host\'s own road when the page has no tunnel', () => {
    const { deps: d, asked } = deps()
    addressAnswerersOf(d)('https://www.example-web2.test:8443')
    expect(asked).toEqual([{ host: 'www.example-web2.test', route: undefined }])
  })

  it('asks on the route of the front that carries the website', () => {
    const { deps: d, asked } = deps({ askRouteOf: () => ({ route: 'nym' }) })
    addressAnswerersOf(d)('https://www.example-web2.test')
    expect(asked).toEqual([{ host: 'www.example-web2.test', route: 'nym' }])
  })

  it('asks on the tunnel the tab chose over the website\'s own', () => {
    const { deps: d, asked } = deps({ askRouteOf: () => ({ route: 'nym' }), profileFor: () => 'nym', choiceOfContents: (id) => id === 7 ? 'socks5' : undefined })
    addressAnswerersOf(d)('https://www.example-web2.test', 7)
    expect(asked).toEqual([{ host: 'www.example-web2.test', route: 'socks5' }])
  })

  it('names nothing for a tab that chose to go direct: the direct profile decides no host', () => {
    const { deps: d, asked } = deps({ choiceOfContents: () => 'direct' })
    expect(addressAnswerersOf(d)('https://www.example-web2.test', 7)).toEqual([])
    expect(asked).toEqual([])
  })

  it('names nothing for a page whose front decides no host', () => {
    const { deps: d, asked } = deps({ askRouteOf: () => undefined })
    expect(addressAnswerersOf(d)('https://www.example-web2.test')).toEqual([])
    expect(asked).toEqual([])
  })

  it('asks on the host\'s own road for a tab whose choice leaves the website no profile', () => {
    const { deps: d, asked } = deps({ askRouteOf: () => ({ route: 'nym' }), choiceOfContents: () => 'socks5' })
    addressAnswerersOf(d)('http://127.0.0.1:8080', 3)
    expect(asked).toEqual([{ host: '127.0.0.1', route: undefined }])
  })

  it('names nothing for an installed app, whose front carries no host on the integration path', () => {
    const { deps: d, asked } = deps({ isApp: () => true })
    expect(addressAnswerersOf(d)('https://www.example-web2.test')).toEqual([])
    expect(asked).toEqual([])
  })

  it('names nothing for an origin that is no web host', () => {
    const { deps: d, asked } = deps()
    for (const origin of ['orivon://settings', 'file://', 'not a url', 'ipfs://bafy']) expect(addressAnswerersOf(d)(origin)).toEqual([])
    expect(asked).toEqual([])
  })

  it('falls back to the row id for an answerer the registry no longer holds', () => {
    const { deps: d } = deps({ entries: () => [] })
    expect(addressAnswerersOf(d)('https://www.example-web2.test')).toEqual([{ row: ROW, name: ROW }])
  })

  it('names nothing when the router holds no address answer for the host', () => {
    const { deps: d } = deps({ answerOf: () => ({ decision: undefined, rows: [] }) })
    expect(addressAnswerersOf(d)('https://www.example-web2.test')).toEqual([])
  })
})

// The router forgets a decision after ten minutes, when another connection replaces it, and past its bound: a page that is still open is held to what answered it
// when it loaded, never to what the router holds by the time the shield is asked.
describe('addressAnswerersOf, for a page that stays open', () => {
  const LAPSED = { decision: undefined, rows: [] } as const

  it('keeps naming the rows that answered when the document was answered, after the router has forgotten the decision', () => {
    const { deps: d, asked } = deps({ answerOf: () => LAPSED, shownAnswer: (id, origin) => id === 7 && origin === 'https://www.example-web2.test' ? { decision: 'address', rows: [ROW, OTHER] } : undefined })
    expect(addressAnswerersOf(d)('https://www.example-web2.test', 7)).toEqual([{ row: ROW, name: 'Web2 names' }, { row: OTHER, name: 'Other names' }])
    expect(asked).toEqual([])
  })

  it('keeps them when another connection has since replaced the decision with one for content', () => {
    const { deps: d } = deps({ answerOf: () => ({ decision: 'content', rows: [] }), shownAnswer: () => ({ decision: 'address', rows: [ROW] }) })
    expect(addressAnswerersOf(d)('https://www.example-web2.test', 7)).toEqual([{ row: ROW, name: 'Web2 names' }])
  })

  it('names nobody for a document that was not answered with an address, whatever the router holds now for its host', () => {
    const { deps: d } = deps({ shownAnswer: () => ({ decision: 'content', rows: [] }) })
    expect(addressAnswerersOf(d)('https://www.example-web2.test', 7)).toEqual([])
  })

  it('asks the router when nothing was noted for the document, and when no tab is named', () => {
    const { deps: d, asked } = deps()
    expect(addressAnswerersOf(d)('https://www.example-web2.test', 7)).toEqual([{ row: ROW, name: 'Web2 names' }])
    expect(addressAnswerersOf(d)('https://www.example-web2.test')).toEqual([{ row: ROW, name: 'Web2 names' }])
    expect(asked).toHaveLength(2)
  })

  it('names nothing noted for an installed app', () => {
    const { deps: d } = deps({ isApp: () => true, shownAnswer: () => ({ decision: 'address', rows: [ROW] }) })
    expect(addressAnswerersOf(d)('https://www.example-web2.test', 7)).toEqual([])
  })
})

describe('addressProvedByOf', () => {
  const NODE = { row: 'https://node.example#node', name: 'Added node' }
  const PROVED = { decision: 'address', rows: [ROW], provedBy: ['nadded0000001', 'nlost00000001'] } as const
  const nodeRowOf = (handle: string) => handle === 'nadded0000001' ? NODE : undefined

  it('names the node each handle of the answer stands for, and a node this browser no longer holds as one nobody rated, never leaving it out', () => {
    const { deps: d } = deps({ answerOf: () => PROVED, nodeRowOf })
    expect(addressProvedByOf(d)('https://www.example-web2.test')).toEqual([NODE, { row: 'node:nlost00000001', name: FORGOTTEN_NODE }])
  })

  it('holds every handle as a node nobody rated when the node list is not given', () => {
    const { deps: d } = deps({ answerOf: () => PROVED })
    expect(addressProvedByOf(d)('https://www.example-web2.test')).toEqual([{ row: 'node:nadded0000001', name: FORGOTTEN_NODE }, { row: 'node:nlost00000001', name: FORGOTTEN_NODE }])
  })

  it('names the nodes of the answer the document noted when the router holds another since', () => {
    const { deps: d } = deps({ answerOf: () => ({ decision: 'content', rows: [] }), shownAnswer: () => PROVED, nodeRowOf })
    expect(addressProvedByOf(d)('https://www.example-web2.test', 7)).toEqual([NODE, { row: 'node:nlost00000001', name: FORGOTTEN_NODE }])
  })

  it('names none for an answer that named none, and for a page whose front decides no host or that is no web host', () => {
    expect(addressProvedByOf(deps({ nodeRowOf }).deps)('https://www.example-web2.test')).toEqual([])
    expect(addressProvedByOf(deps({ answerOf: () => PROVED, nodeRowOf, askRouteOf: () => undefined }).deps)('https://www.example-web2.test')).toEqual([])
    expect(addressProvedByOf(deps({ answerOf: () => PROVED, nodeRowOf, isApp: () => true }).deps)('https://www.example-web2.test')).toEqual([])
    expect(addressProvedByOf(deps({ answerOf: () => PROVED, nodeRowOf }).deps)('orivon://settings')).toEqual([])
  })
})

// A resolver that declares a code of a node reads through the person's nodes, so an address answer of it that names none is one no node is known to have proved.
describe('addressProvedByOf, for an address answer that names no node', () => {
  const NODE = { row: 'https://node.example#node', name: 'Added node' }
  const UNNAMED = { decision: 'address', rows: [ROW] } as const
  const readsOnly = (...rows: string[]) => (row: string): boolean => rows.includes(row)
  const NOT_NAMED = [{ row: UNNAMED_NODES_ROW, name: UNNAMED_NODES }]

  it('names the nodes nobody can name when a row that could have answered declares a node code', () => {
    expect(addressProvedByOf(deps({ answerOf: () => UNNAMED, readsThroughNode: readsOnly(ROW) }).deps)('https://www.example-web2.test')).toEqual(NOT_NAMED)
    expect(addressProvedByOf(deps({ answerOf: () => ({ decision: 'address', rows: [ROW, OTHER] }), readsThroughNode: readsOnly(OTHER) }).deps)('https://www.example-web2.test')).toEqual(NOT_NAMED)
  })

  it('names the same for the answer the document noted, whatever the router holds now', () => {
    const { deps: d } = deps({ answerOf: () => ({ decision: undefined, rows: [] }), shownAnswer: () => UNNAMED, readsThroughNode: readsOnly(ROW) })
    expect(addressProvedByOf(d)('https://www.example-web2.test', 7)).toEqual(NOT_NAMED)
  })

  it('names nothing when no row that could have answered declares a node code, or when none is told', () => {
    expect(addressProvedByOf(deps({ answerOf: () => UNNAMED, readsThroughNode: readsOnly(OTHER) }).deps)('https://www.example-web2.test')).toEqual([])
    expect(addressProvedByOf(deps({ answerOf: () => UNNAMED }).deps)('https://www.example-web2.test')).toEqual([])
  })

  it('names only the nodes the answer names, and nothing for an answer that is not an address', () => {
    const named = { decision: 'address', rows: [ROW], provedBy: ['nadded0000001'] } as const
    expect(addressProvedByOf(deps({ answerOf: () => named, nodeRowOf: () => NODE, readsThroughNode: readsOnly(ROW) }).deps)('https://www.example-web2.test')).toEqual([NODE])
    for (const decision of ['content', 'engine', undefined] as const) expect(addressProvedByOf(deps({ answerOf: () => ({ decision, rows: [ROW] }), readsThroughNode: readsOnly(ROW) }).deps)('https://www.example-web2.test')).toEqual([])
  })
})

describe('usesChainNode', () => {
  const view = createStandardRegistry(OFFICIAL_MODULES).asView()
  const reading = (...codes: string[]): Parameters<typeof usesChainNode>[0] => ({ uses: codes.map((code) => ({ code })) }) as never

  it('is true for a row that uses a code of a node of a chain, whichever profile of it', () => {
    expect(usesChainNode(reading('ETH_NET_0_1_READONLY'), view)).toBe(true)
    expect(usesChainNode(reading('NAMES_0_1', 'ETH_NET_0_1'), view)).toBe(true)
  })

  it('reads the uses of a declaration as much as the uses a row Orivon ships lists', () => {
    expect(usesChainNode({ declaration: { uses: [{ code: 'ETH_NET_0_1_READONLY', why: 'reads' }] } } as never, view)).toBe(true)
  })

  it('is false for a row that uses no code, a code that is no node\'s, a node that proves nothing, or a code nothing defines', () => {
    expect(usesChainNode(reading(), view)).toBe(false)
    expect(usesChainNode({} as never, view)).toBe(false)
    expect(usesChainNode(reading('NAMES_0_3'), view)).toBe(false)
    expect(usesChainNode(reading('IPFS_0_1', 'ETH_PRICE_0_1'), view)).toBe(false)
    expect(usesChainNode(reading('NOPE_0_1'), view)).toBe(false)
  })

  it('is true for a row that uses any code while the registry of standards is not up: nothing says it reads through none', () => {
    expect(usesChainNode(reading('NAMES_0_3'), undefined)).toBe(true)
    expect(usesChainNode(reading(), undefined)).toBe(false)
  })
})

describe('readsThroughNodeFor', () => {
  const view = createStandardRegistry(OFFICIAL_MODULES).asView()
  const entries = [{ id: 'node-reader', uses: [{ code: 'ETH_NET_0_1_READONLY' }] }, { id: 'no-node', uses: [{ code: 'NAMES_0_3' }] }, { id: 'names-provider', provides: ['NAMES_0_3'] }]
  const ctx = { integrations: { entries: () => entries }, standards: { view } } as never

  it('says whether the registry row declares a code of a node, and no for a row the registry does not hold', () => {
    const reads = readsThroughNodeFor(ctx)
    expect([reads('node-reader'), reads('no-node'), reads('removed')]).toEqual([true, false, false])
  })

  it('holds no row to read through a node while the registry of integrations is not up', () => {
    expect(readsThroughNodeFor({ standards: { view } } as never)('node-reader')).toBe(false)
  })
})

describe('readsThroughNodeFor, through the integrations that provide the codes a row uses', () => {
  const view = createStandardRegistry(OFFICIAL_MODULES).asView()
  const reading = (id: string, uses: string[], provides: string[] = []): never => ({ id, uses: uses.map((code) => ({ code })), provides }) as never
  const NODE_CODE = 'ETH_NET_0_1_READONLY'
  const ctxOf = (...entries: never[]): never => ({ integrations: { entries: () => entries }, standards: { view } }) as never

  it('is true for a resolver that uses a code another integration provides, when that integration uses a code of a node', () => {
    const reads = readsThroughNodeFor(ctxOf(reading('R', ['NAMES_0_3']), reading('P', [NODE_CODE], ['NAMES_0_3'])))
    expect([reads('R'), reads('P')]).toEqual([true, true])
  })

  it('follows a code through more than one integration', () => {
    const reads = readsThroughNodeFor(ctxOf(reading('R', ['NAMES_0_3']), reading('P', ['ADDRESS_LIST_0_1'], ['NAMES_0_3']), reading('Q', [NODE_CODE], ['ADDRESS_LIST_0_1'])))
    expect(reads('R')).toBe(true)
  })

  it('follows a code an integration may do without, as it may be used', () => {
    const optional = { id: 'R', uses: [{ code: 'NAMES_0_3', optional: true }] } as never
    expect(readsThroughNodeFor(ctxOf(optional, reading('P', [NODE_CODE], ['NAMES_0_3'])))('R')).toBe(true)
  })

  it('is false when the integrations that provide its codes read through no node, and for an integration that provides a code it does not use', () => {
    const reads = readsThroughNodeFor(ctxOf(reading('R', ['NAMES_0_3']), reading('P', ['IPFS_0_1'], ['NAMES_0_3']), reading('S', [], ['IPFS_0_1']), reading('Q', [NODE_CODE], ['ETH_PRICE_0_1'])))
    expect(reads('R')).toBe(false)
  })

  it('holds a resolver whose provider is itself a node, reached through a code that is no node\'s: what it provides says it is one', () => {
    const node = reading('P', [], ['NAMES_0_3', NODE_CODE])
    expect(readsThroughNodeFor(ctxOf(reading('R', ['NAMES_0_3']), node))('R')).toBe(true)
    expect(readsThroughNodeFor(ctxOf(reading('R', ['NAMES_0_3']), reading('P', [], ['NAMES_0_3', 'ETH_PRICE_0_1'])))('R')).toBe(false)
  })

  it('holds a node provider reached at the second integration as at the first, and does not hold a resolver for the codes it provides itself', () => {
    expect(readsThroughNodeFor(ctxOf(reading('R', ['NAMES_0_3']), reading('P', ['ADDRESS_LIST_0_1'], ['NAMES_0_3']), reading('Q', [], ['ADDRESS_LIST_0_1', NODE_CODE])))('R')).toBe(true)
    expect(readsThroughNodeFor(ctxOf(reading('R', ['NAMES_0_3'], [NODE_CODE]), reading('P', [], ['NAMES_0_3'])))('R')).toBe(false)
  })

  it('holds a resolver whose provider is gone: a code nothing provides may have filled its cache through a node while something did', () => {
    expect(readsThroughNodeFor(ctxOf(reading('R', ['NAMES_0_3']), reading('P', [], ['NAMES_0_3'])))('R')).toBe(false)
    expect(readsThroughNodeFor(ctxOf(reading('R', ['NAMES_0_3'])))('R')).toBe(true)
  })

  it('holds a resolver whose only provider of a code it uses is itself: a cache it filled under that code has nothing to look at', () => {
    expect(readsThroughNodeFor(ctxOf(reading('R', ['NAMES_0_3'], ['NAMES_0_3'])))('R')).toBe(true)
    expect(readsThroughNodeFor(ctxOf(reading('R', ['NAMES_0_3'], ['NAMES_0_3']), reading('P', [], ['NAMES_0_3'])))('R')).toBe(false)
  })

  it('holds a resolver whose provider uses a code that only that provider itself provides, and does not when another integration provides it too', () => {
    expect(readsThroughNodeFor(ctxOf(reading('R', ['NAMES_0_3']), reading('P', ['ADDRESS_LIST_0_1'], ['NAMES_0_3', 'ADDRESS_LIST_0_1'])))('R')).toBe(true)
    expect(readsThroughNodeFor(ctxOf(reading('R', ['NAMES_0_3']), reading('P', ['ADDRESS_LIST_0_1'], ['NAMES_0_3']), reading('Q', [], ['ADDRESS_LIST_0_1'])))('R')).toBe(false)
  })

  it('holds a resolver whose provider reads a code nothing provides, at any depth within the bound', () => {
    expect(readsThroughNodeFor(ctxOf(reading('R', ['NAMES_0_3']), reading('P', ['IPFS_0_1'], ['NAMES_0_3'])))('R')).toBe(true)
    expect(readsThroughNodeFor(ctxOf(reading('R', ['NAMES_0_3']), reading('P', ['ADDRESS_LIST_0_1'], ['NAMES_0_3']), reading('Q', ['IPFS_0_1'], ['ADDRESS_LIST_0_1'])))('R')).toBe(true)
  })

  it('holds a code it may do without as well: its cache was filled while the provider was installed', () => {
    const optional = { id: 'R', uses: [{ code: 'NAMES_0_3', optional: true }] } as never
    expect(readsThroughNodeFor(ctxOf(optional))('R')).toBe(true)
  })

  it('caps the page of a resolver whose provider was removed, never rating it by the resolver\'s row alone', () => {
    const reads = readsThroughNodeFor(ctxOf(reading(ROW, ['NAMES_0_3'])))
    const { deps: d } = deps({ answerOf: () => ({ decision: 'address', rows: [ROW] }), readsThroughNode: reads })
    expect(addressProvedByOf(d)('https://www.example-web2.test')).toEqual([{ row: UNNAMED_NODES_ROW, name: UNNAMED_NODES }])
  })

  // R uses a code P1 provides, P1 a code P2 provides, and so on: the walk looks at R and three providers, and a provider past them it has reached and not looked at is held.
  const CHAIN = ['NAMES_0_3', 'ADDRESS_LIST_0_1', 'IPFS_0_1', 'ETH_PRICE_0_1']
  const chain = (links: number, last: string[]): never[] => [
    reading('R', [CHAIN[0] as string]),
    ...Array.from({ length: links }, (_, at) => reading(`P${String(at + 1)}`, at + 1 === links ? last : [CHAIN[at + 1] as string], [CHAIN[at] as string]))
  ]

  it('holds a chain of providers one deeper than the bound, whether or not the last one reads through a node: the walk did not look at it', () => {
    expect(readsThroughNodeFor(ctxOf(...chain(4, [NODE_CODE])))('R')).toBe(true)
    expect(readsThroughNodeFor(ctxOf(...chain(4, [])))('R')).toBe(true)
  })

  it('looks at every integration within the bound: a chain that ends there reads through a node only when the last one does', () => {
    expect(readsThroughNodeFor(ctxOf(...chain(3, [NODE_CODE])))('R')).toBe(true)
    expect(readsThroughNodeFor(ctxOf(...chain(3, [])))('R')).toBe(false)
  })

  it('ends on a loop of integrations that call each other, and answers for the ones that read through a node', () => {
    const loop = [reading('A', ['NAMES_0_3'], ['IPFS_0_1']), reading('B', ['IPFS_0_1'], ['NAMES_0_3'])]
    expect(readsThroughNodeFor(ctxOf(...loop))('A')).toBe(false)
    expect(readsThroughNodeFor(ctxOf(...loop, reading('C', [NODE_CODE], ['IPFS_0_1'])))('A')).toBe(true)
  })

  it('reads the entries once per integration however many keys it is installed under', () => {
    const entries = [reading('R', ['NAMES_0_3']), reading('R', ['NAMES_0_3']), reading('P', [NODE_CODE], ['NAMES_0_3']), reading('P', [NODE_CODE], ['NAMES_0_3'])]
    expect(readsThroughNodeVia(entries[0] as never, entries as never, view)).toBe(true)
  })

  it('holds the answer a resolver gave from its cache to the unnamed nodes row when the code it uses is served through a node', () => {
    const reads = readsThroughNodeFor(ctxOf(reading(ROW, ['NAMES_0_3']), reading(OTHER, [NODE_CODE], ['NAMES_0_3'])))
    const { deps: d } = deps({ answerOf: () => ({ decision: 'address', rows: [ROW] }), readsThroughNode: reads })
    expect(addressProvedByOf(d)('https://www.example-web2.test')).toEqual([{ row: UNNAMED_NODES_ROW, name: UNNAMED_NODES }])
  })
})

describe('unprovenAnswerOf', () => {
  const ADDRESS_UNNAMED = { decision: 'address', rows: [] } as const
  const UNDECIDED = { decision: undefined, rows: [] } as const

  it('says an address answer that names no row is `address`, whether the router holds it still or the document noted it', () => {
    expect(unprovenAnswerOf(deps({ answerOf: () => ADDRESS_UNNAMED }).deps)('https://www.example-web2.test')).toBe('address')
    expect(unprovenAnswerOf(deps({ answerOf: () => UNDECIDED, shownAnswer: () => ADDRESS_UNNAMED }).deps)('https://www.example-web2.test', 7)).toBe('address')
  })

  it('says a host of the integration path that no decision stands for is `undecided`: a page with nothing to say how it loaded', () => {
    expect(unprovenAnswerOf(deps({ answerOf: () => UNDECIDED }).deps)('https://www.example-web2.test')).toBe('undecided')
    expect(unprovenAnswerOf(deps({ answerOf: () => UNDECIDED, shownAnswer: () => UNDECIDED }).deps)('https://www.example-web2.test', 7)).toBe('undecided')
  })

  it('says nothing for a host the path does not take', () => {
    expect(unprovenAnswerOf(deps({ answerOf: () => UNDECIDED, onIntegrationPath: () => false }).deps)('https://www.example-web2.test')).toBeUndefined()
  })

  it('says nothing when a row is named, or when the front decided content or the engine', () => {
    expect(unprovenAnswerOf(deps().deps)('https://www.example-web2.test')).toBeUndefined()
    for (const decision of ['content', 'engine'] as const) expect(unprovenAnswerOf(deps({ answerOf: () => ({ decision, rows: [] }) }).deps)('https://www.example-web2.test')).toBeUndefined()
  })

  it('says nothing for an installed app, a tab that chose to go direct, an origin that is no web host and a page whose front decides no host', () => {
    expect(unprovenAnswerOf(deps({ answerOf: () => UNDECIDED, isApp: () => true }).deps)('https://www.example-web2.test')).toBeUndefined()
    expect(unprovenAnswerOf(deps({ answerOf: () => UNDECIDED, choiceOfContents: () => 'direct' }).deps)('https://www.example-web2.test', 7)).toBeUndefined()
    expect(unprovenAnswerOf(deps({ answerOf: () => UNDECIDED }).deps)('orivon://settings')).toBeUndefined()
    expect(unprovenAnswerOf(deps({ answerOf: () => UNDECIDED, askRouteOf: () => undefined }).deps)('https://www.example-web2.test')).toBeUndefined()
  })
})

describe('addressAnswerersFor, over the browser\'s router and routes', () => {
  const HOST = 'www.example-web2.test'
  const hub = (routed: boolean): { isRouted: (origin: string) => boolean, askRouteOf: () => undefined, profileFor: () => undefined, isApp: () => boolean } =>
    ({ isRouted: () => routed, askRouteOf: () => undefined, profileFor: () => undefined, isApp: () => false })
  const ctx = (routed: boolean, entries: Array<{ id: string, name: string }>): Parameters<typeof addressAnswerersFor>[0] =>
    ({ integrations: { entries: () => entries }, routes: { hub: hub(routed) } }) as unknown as Parameters<typeof addressAnswerersFor>[0]

  it('names the rows the name front answered with an address for a website on no tunnel, which the front of the sessions that follow the system carries', () => {
    NAME_ROUTER.setGroups([{ key: '*', rows: [{ kind: 'integration', id: ROW, state: 'on' }, { kind: 'engine', id: 'chromium', state: 'on' }] }])
    try {
      NAME_ROUTER.record(HOST, 'address', undefined)
      expect(addressAnswerersFor(ctx(false, [{ id: ROW, name: 'Web2 names' }]))(`https://${HOST}`)).toEqual([{ row: ROW, name: 'Web2 names' }])
      expect(addressAnswerersFor(ctx(false, [{ id: ROW, name: 'Web2 names' }]))('https://www.other-web2.test')).toEqual([])
    } finally {
      NAME_ROUTER.setGroups([])
    }
  })

  it('reads what the document noted when it is given the notes, and the router when it is not', () => {
    NAME_ROUTER.setGroups([{ key: '*', rows: [{ kind: 'integration', id: ROW, state: 'on' }, { kind: 'engine', id: 'chromium', state: 'on' }] }])
    try {
      const entries = [{ id: ROW, name: 'Web2 names' }]
      const noted = (id: number, origin: string): { decision: 'address', rows: string[] } | undefined => id === 7 && origin === `https://${HOST}` ? { decision: 'address', rows: [ROW] } : undefined
      expect(addressAnswerersFor(ctx(false, entries), noted)(`https://${HOST}`, 7)).toEqual([{ row: ROW, name: 'Web2 names' }])
      expect(addressAnswerersFor(ctx(false, entries))(`https://${HOST}`, 7)).toEqual([])
      expect(unprovenAnswerFor(ctx(false, entries), noted)(`https://${HOST}`, 7)).toBeUndefined()
      expect(unprovenAnswerFor(ctx(false, entries))(`https://${HOST}`, 7)).toBe('undecided')
    } finally {
      NAME_ROUTER.setGroups([])
    }
  })
})
