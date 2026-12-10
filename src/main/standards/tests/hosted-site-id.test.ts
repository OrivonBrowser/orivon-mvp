import { describe, expect, it } from 'vitest'
import { fail } from '../../../broker/errors.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { nested, topLevel } from '../../../standards/call-context.js'
import type { CallContext } from '../../../standards/call-context.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { NET } from '../../integration-host/tests/channel-fakes.js'
import type { IntegrationChannel } from '../../integration-host/channel.js'
import { hostedSiteIdOf, siteIdOwnerOf } from '../hosted-partition.js'
import type { SiteIdHand } from '../hosted-partition.js'
import { holdsText } from '../id-tripwire.js'
import { createIntegrationProvider } from '../integration-provider.js'
import { createStandardRouter } from '../standard-router.js'
import type { ProviderContext, StandardRouter } from '../standard-router.js'

const SITE = 'https://app.example'
const OTHER_SITE = 'https://other.example'
const MIDDLE = integrationPrincipal('https://middle.example', 'middle') ?? ''
const OTHER_MIDDLE = integrationPrincipal('https://other.example', 'other') ?? ''
const LEAF = integrationPrincipal('https://leaf.example', 'leaf') ?? ''
const never = new AbortController().signal

/** An id that says whose it is and for which host, so a test reads what a call was handed. */
const hand: SiteIdHand = ({ principal, through }, host) => `id:${principal}${through === undefined ? '' : `+${through}`}@${host}`

describe('whose id a call is handed', () => {
  it('is the calling site\'s own, and another site\'s call is another id', () => {
    expect(siteIdOwnerOf({ caller: SITE })).toEqual({ principal: SITE })
    expect(hostedSiteIdOf(hand, () => {})({ caller: SITE, sender: 7 }, 'host')).toBe(`id:${SITE}@host`)
    expect(hostedSiteIdOf(hand, () => {})({ caller: OTHER_SITE, sender: 7 }, 'host')).toBe(`id:${OTHER_SITE}@host`)
  })

  it('is the pair\'s of the root site and the integration that made the call inside its chain, never the root\'s own', () => {
    const idOf = hostedSiteIdOf(hand, () => {})
    const direct = idOf({ caller: SITE }, 'host')
    const pairs = [MIDDLE, OTHER_MIDDLE].map((middle) => idOf({ caller: middle, root: SITE, onBehalfOf: SITE }, 'host'))
    expect(pairs).toEqual([`id:${SITE}+${MIDDLE}@host`, `id:${SITE}+${OTHER_MIDDLE}@host`])
    expect(new Set([direct, ...pairs]).size).toBe(3)
  })

  it('is the integration\'s own for an integration\'s own call, never a site\'s', () => {
    const idOf = hostedSiteIdOf(hand, () => {})
    expect(siteIdOwnerOf({ caller: MIDDLE })).toEqual({ principal: MIDDLE })
    expect(idOf({ caller: MIDDLE }, 'host')).toBe(`id:${MIDDLE}@host`)
    expect(idOf({ caller: MIDDLE, root: MIDDLE, onBehalfOf: MIDDLE }, 'host')).toBe(`id:${MIDDLE}@host`)
    expect(idOf({ caller: MIDDLE }, 'host')).not.toBe(idOf({ caller: SITE }, 'host'))
    expect(idOf({ caller: MIDDLE }, 'host')).not.toBe(idOf({ caller: OTHER_MIDDLE }, 'host'))
  })

  it('is none for a call the browser made for itself, and for a chain that began at another integration or at the browser', () => {
    const idOf = hostedSiteIdOf(() => { throw new Error('not asked') }, () => {})
    expect(idOf({ caller: 'internal:verifier', onBehalfOf: SITE }, 'host')).toBeUndefined()
    expect(idOf({ caller: 'internal:verifier', root: SITE }, 'host')).toBeUndefined()
    expect(idOf({ caller: LEAF, root: MIDDLE, onBehalfOf: MIDDLE }, 'host')).toBeUndefined()
    expect(idOf({ caller: LEAF, root: 'internal:payments', onBehalfOf: SITE }, 'host')).toBeUndefined()
  })

  it('is refused `unavailable` with the reason in the report, and never names the site, when no id can be named', () => {
    const lines: string[] = []
    const idOf = hostedSiteIdOf(() => { throw new Error('the file of site ids cannot be read') }, (line) => { lines.push(line) })
    expect(() => idOf({ caller: SITE }, 'host')).toThrow(expect.objectContaining({ code: 'unavailable' }))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('cannot be read')
    expect(lines.join('\n')).not.toContain(SITE)
  })
})

interface Seen { readonly code: string, readonly fn: string, readonly siteId?: string, readonly partition?: string }

/** A router over one hosted provider whose fake channel records what it is handed and answers with `answer`. */
function through (answer: (request: Seen) => unknown, asking: SiteIdHand = hand, strikes: string[] = []) {
  const handed: Seen[] = []
  const hosts: string[] = []
  const channel = { call: async (request: Seen) => { handed.push(request); return answer(request) }, provided: () => [NET] } as unknown as IntegrationChannel
  const view = createStandardRegistry([moduleJson() as StandardModule]).asView()
  let router: StandardRouter | undefined
  const provider = createIntegrationProvider({
    principal: LEAF, name: 'Leaf', where: 'a hidden page', codes: [NET],
    channelFor: async () => channel,
    partiesOf: (context: ProviderContext) => router?.partiesOf(context),
    siteIdFor: (parties, host) => { hosts.push(host); return hostedSiteIdOf(asking, () => {})(parties, host) },
    registry: view, strike: (_principal, reason) => { strikes.push(reason) }
  })
  router = createStandardRouter({ registry: view, providers: { providersFor: () => [provider], coreFor: () => [] }, now: () => Date.now() })
  const ask = async (context: CallContext, fn = 'getBlockHeight', args: unknown[] = []): Promise<unknown> => await router.forBroker.call({ ...context, code: NET, fn, args }, never)
  return { ask, handed, hosts, strikes }
}

const second = (parent: CallContext, caller: string): CallContext => {
  const next = nested(parent, caller, 0)
  if (!next.ok) throw new Error('nested')
  return next.context
}

describe('the call an integration answers', () => {
  it('carries the id of the site it serves, and the id of another site is never the first one\'s', async () => {
    const { ask, handed } = through(() => 1)
    await ask(topLevel(SITE, Date.now(), 10_000, undefined, 7))
    await ask(topLevel(OTHER_SITE, Date.now(), 10_000, undefined, 7))
    expect(handed.map((each) => each.siteId)).toEqual([`id:${SITE}@${LEAF}`, `id:${OTHER_SITE}@${LEAF}`])
  })

  it('carries the pair\'s id for a call inside the site\'s chain, at every depth, never the root\'s own', async () => {
    const { ask, handed } = through(() => 1)
    const first = topLevel(SITE, Date.now(), 10_000, undefined, 7)
    const inside = second(first, MIDDLE)
    await ask(inside)
    await ask(second(inside, OTHER_MIDDLE))
    await ask(first)
    expect(handed.map((each) => each.siteId)).toEqual([`id:${SITE}+${MIDDLE}@${LEAF}`, `id:${SITE}+${OTHER_MIDDLE}@${LEAF}`, `id:${SITE}@${LEAF}`])
  })

  it('carries none for a call the browser made for itself, the integration\'s own id for the integration\'s own call, and none in a chain another integration began', async () => {
    const { ask, handed } = through(() => 1)
    await ask(second(topLevel('internal:verifier', Date.now(), 10_000, `load of ${SITE}`), MIDDLE))
    await ask(topLevel(MIDDLE, Date.now(), 10_000))
    await ask(second(topLevel(MIDDLE, Date.now(), 10_000), OTHER_MIDDLE))
    expect(handed.map((each) => each.siteId)).toEqual([undefined, `id:${MIDDLE}@${LEAF}`, undefined])
  })

  it('carries it whatever the function, a read or a write, whatever the code', async () => {
    const { ask, handed } = through((request) => request.fn === 'broadcastTransaction' ? 'abc' : 1)
    const context = topLevel(SITE, Date.now(), 10_000, undefined, 7)
    await ask(context, 'getBlockHeight')
    await ask(context, 'broadcastTransaction', [new Uint8Array(4)])
    expect(handed.map((each) => each.siteId)).toEqual([`id:${SITE}@${LEAF}`, `id:${SITE}@${LEAF}`])
  })

  it('is named for the host that answers, which is the integration\'s own host or its instance on a route', async () => {
    const { ask, hosts } = through(() => 1)
    await ask(topLevel(SITE, Date.now(), 10_000, undefined, 7))
    expect(hosts).toEqual([LEAF])
  })

  it('is refused `unavailable`, a write as well as a read, with nothing sent, when no id can be named', async () => {
    const { ask, handed } = through(() => 1, () => { throw fail('unavailable', 'no') })
    await expect(ask(topLevel(SITE, Date.now(), 10_000, undefined, 7))).rejects.toMatchObject({ code: 'unavailable' })
    await expect(ask(topLevel(SITE, Date.now(), 10_000, undefined, 7), 'broadcastTransaction', [new Uint8Array(4)])).rejects.toMatchObject({ code: 'unavailable' })
    expect(handed).toEqual([])
  })
})

describe('an answer that holds the id the integration was handed', () => {
  const ID = `id:${SITE}@${LEAF}`

  it('is refused and the integration is struck, whether the id is the answer, a text in it, a name in it or bytes in it', async () => {
    for (const held of [ID, `height ${ID}`, { nested: [{ value: ID }] }, { [ID]: 1 }, new TextEncoder().encode(`xx${ID}xx`)]) {
      const strikes: string[] = []
      const { ask } = through(() => held, hand, strikes)
      await expect(ask(topLevel(SITE, Date.now(), 10_000, undefined, 7))).rejects.toMatchObject({ code: 'unavailable' })
      expect(strikes).toHaveLength(1)
      expect(strikes[0]).not.toContain(SITE)
    }
  })

  it('is refused as a write is refused when it is a write: `timeout`, as the integration may have sent it', async () => {
    const strikes: string[] = []
    const { ask } = through(() => ID, hand, strikes)
    await expect(ask(topLevel(SITE, Date.now(), 10_000, undefined, 7), 'broadcastTransaction', [new Uint8Array(4)])).rejects.toMatchObject({ code: 'timeout' })
    expect(strikes).toHaveLength(1)
  })

  it('is not one when the answer holds another site\'s id, or the id with a character changed, which is all the tripwire looks for', async () => {
    expect(holdsText(`id:${OTHER_SITE}@${LEAF}`, ID)).toBe(false)
    expect(holdsText(ID.toUpperCase(), ID)).toBe(false)
    expect(holdsText(ID.slice(1), ID)).toBe(false)
  })

  it('is not struck for an answer that holds no id', async () => {
    const { ask, strikes } = through(() => 812)
    await expect(ask(topLevel(SITE, Date.now(), 10_000, undefined, 7))).resolves.toBe(812)
    expect(strikes).toEqual([])
  })

  it('is looked for in the entries of a map and the values of a set, as in any other value', () => {
    expect(holdsText(new Map([['name', 'has x in it']]), 'x')).toBe(true)
    expect(holdsText(new Map([['has x in it', 1]]), 'x')).toBe(true)
    expect(holdsText(new Set(['has x in it']), 'x')).toBe(true)
    expect(holdsText(new Map([['name', new Set(['no'])]]), 'x')).toBe(false)
  })

  it('is looked for to a bounded depth and size, a cycle ends the walk, and an answer too deep or too large to be walked is refused', () => {
    const cycle: Record<string, unknown> = { a: 1 }
    cycle['self'] = cycle
    expect(holdsText(cycle, 'x')).toBe(false)
    let deep: unknown = 'x'
    for (let level = 0; level < 100; level += 1) deep = [deep]
    expect(holdsText(deep, 'x')).toBe(true)
    expect(holdsText(Array.from({ length: 1_000_001 }, () => 'no'), 'x')).toBe(true)
    expect(holdsText([[['x']]], 'x')).toBe(true)
    expect(holdsText([[['y']]], 'x')).toBe(false)
  })
})
