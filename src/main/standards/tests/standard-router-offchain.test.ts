// A call in a chain whose root follows no off-chain lookup (an AI agent, a protocol integration) tells whichever node answers it, the core's or an installed one, to
// follow none: the router hands every provider `ccipRead: false` for `ETH_NET_0_1.call`, so no node reaches an address a contract chose. A call in any other chain is
// handed as it was made, and no other function is touched.

import { describe, expect, it } from 'vitest'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { handedArguments } from '../call-rules.js'
import { createStandardsService } from '../standards-service.js'
import { createStandardRouter, type CodeProvider } from '../standard-router.js'

const ADDRESS = '0x00000000000000000000000000000000000000aa'
const ROOTED = 'integration:agent'
const SITE = 'https://site.example'
const NODE = 'ETH_NET_0_1'
const answered = { data: new Uint8Array([1]), revert: null, offchainLookup: null }

function world (followers: readonly string[] = [ROOTED]) {
  const seen: Array<{ readonly fn: string, readonly args: readonly unknown[] }> = []
  const provider = (id: string): CodeProvider => ({
    id, name: id, where: 'here', codes: [NODE],
    call: async (_code, fn, args) => {
      seen.push({ fn, args })
      return fn === 'call' ? answered : 7
    }
  })
  const first = provider('core-node')
  const router = createStandardRouter({
    registry: createStandardRegistry(OFFICIAL_MODULES).asView(),
    providers: { providersFor: () => [first], coreFor: () => [] },
    now: () => 1_000_000,
    followsNoOffchain: () => (party) => followers.includes(party)
  })
  return { router, seen }
}

const call = (router: ReturnType<typeof world>['router'], party: string, args: readonly unknown[], fn = 'call', code = NODE): Promise<unknown> =>
  router.callInternal('internal:browser', code, fn, args, { onBehalfOf: party })

describe('ETH_NET_0_1.call in a chain that follows no off-chain lookup', () => {
  it('is handed ccipRead false, whichever node answers, when the call is made for the chain\'s root', async () => {
    const { router, seen } = world()
    await call(router, ROOTED, [{ to: ADDRESS }])
    await call(router, ROOTED, [{ to: ADDRESS }, 'latest', { ccipRead: true }])
    expect(seen.map((each) => each.args)).toEqual([
      [{ to: ADDRESS }, 'latest', { ccipRead: false }],
      [{ to: ADDRESS }, 'latest', { ccipRead: false }]
    ])
  })

  it('is handed as it was made when the call is made for a site, so a site that is granted a lookup keeps it', async () => {
    const { router, seen } = world()
    await call(router, SITE, [{ to: ADDRESS }, 'latest', { ccipRead: true }])
    await call(router, SITE, [{ to: ADDRESS }])
    expect(seen.map((each) => each.args)).toEqual([[{ to: ADDRESS }, 'latest', { ccipRead: true }], [{ to: ADDRESS }]])
  })

  it('is handed as it was made when no chain follows no lookup, and when no party is named', async () => {
    const none = world([])
    await call(none.router, ROOTED, [{ to: ADDRESS }, 'latest', { ccipRead: true }])
    expect(none.seen[0]?.args).toEqual([{ to: ADDRESS }, 'latest', { ccipRead: true }])
    const { router, seen } = world()
    await router.callInternal('internal:browser', NODE, 'call', [{ to: ADDRESS }, 'latest', { ccipRead: true }], {})
    expect(seen[0]?.args).toEqual([{ to: ADDRESS }, 'latest', { ccipRead: true }])
  })

  it('leaves any other function of the node as it was made', async () => {
    const { router, seen } = world()
    await call(router, ROOTED, [], 'blockNumber')
    expect(seen).toEqual([{ fn: 'blockNumber', args: [] }])
  })
})

// A name resolver's host asks the node inside the call it is answering and, since any resolver may name `ccipRead: true` while it answers, the channel hands that through (`channel-ccip.ts`):
// whether a node follows it is what the router says of whom the chain serves, so the call is made as the resolver makes it, with the chain's party in `onBehalfOf`.
describe('ETH_NET_0_1.call a name resolver makes inside the call it answers', () => {
  const RESOLVER = 'integration:resolver'
  const named = [{ to: ADDRESS }, 'latest', { ccipRead: true }]

  async function inside (followers: readonly string[], party: string): Promise<readonly unknown[] | undefined> {
    const { router, seen } = world(followers)
    await router.forBroker.call({ caller: RESOLVER, root: party, onBehalfOf: party, depth: 2, deadlineAt: 1_060_000, code: NODE, fn: 'call', args: named }, new AbortController().signal)
    return seen[0]?.args
  }

  it('is handed ccipRead false in a chain an AI agent or a protocol integration roots, though it names true', async () => {
    expect(await inside([ROOTED], ROOTED)).toEqual([{ to: ADDRESS }, 'latest', { ccipRead: false }])
    expect(await inside(['integration:protocol', ROOTED], 'integration:protocol')).toEqual([{ to: ADDRESS }, 'latest', { ccipRead: false }])
  })

  it('is handed ccipRead true in the chain of a site or of the browser, as the resolver named it', async () => {
    expect(await inside([ROOTED], SITE)).toEqual(named)
    expect(await inside([ROOTED], 'internal:browser')).toEqual(named)
  })
})

describe('handedArguments', () => {
  it('changes only the options of ETH_NET_0_1.call and only for a chain that follows no lookup', () => {
    expect(handedArguments(NODE, 'call', [{ to: ADDRESS }], true)).toEqual([{ to: ADDRESS }, 'latest', { ccipRead: false }])
    expect(handedArguments(NODE, 'call', [{ to: ADDRESS }, 'latest', { ccipRead: true, gas: 1 }], true)).toEqual([{ to: ADDRESS }, 'latest', { ccipRead: false, gas: 1 }])
    expect(handedArguments(NODE, 'call', [{ to: ADDRESS }], false)).toEqual([{ to: ADDRESS }])
    expect(handedArguments('GNOSIS_NET_0_1', 'call', [{ to: ADDRESS }], true)).toEqual([{ to: ADDRESS }])
    expect(handedArguments('NAMES_0_1', 'resolve', ['a.eth'], true)).toEqual(['a.eth'])
  })
})

describe('the standards service that tells the router which chains follow no lookup', () => {
  it('hands ccipRead false to a node reached for the party it names, and to no other, once it is told', async () => {
    const service = createStandardsService({ now: Date.now })
    const seen: unknown[][] = []
    service.providers.add({ id: 'node', name: 'node', where: 'here', codes: [NODE], call: async (_code, _fn, args) => { seen.push([...args]); return answered } })
    const ask = async (party: string): Promise<void> => { await service.router.callInternal('internal:browser', NODE, 'call', [{ to: ADDRESS }, 'latest', { ccipRead: true }], { onBehalfOf: party }) }
    await ask(ROOTED)
    service.followNoOffchain((party) => party === ROOTED)
    await ask(ROOTED)
    await ask(SITE)
    expect(seen).toEqual([[{ to: ADDRESS }, 'latest', { ccipRead: true }], [{ to: ADDRESS }, 'latest', { ccipRead: false }], [{ to: ADDRESS }, 'latest', { ccipRead: true }]])
  })
})
