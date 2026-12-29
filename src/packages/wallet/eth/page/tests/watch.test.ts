// What the `ethereum` door owes a page that listens: `watch` compares what the page was told with what is there now, and `tick` reads the chain once for the whole door. Which pages are
// watched, when, and how events queue for a tab is the browser's.
import { describe, expect, it } from 'vitest'
import { fail } from '../../../../../broker/errors.js'
import { MINE, ORIGIN, OTHER, handlerOf, row, worldOf } from './support.js'
import type { World } from './support.js'

const SEPOLIA = 11_155_111
const CONNECTED = [row('ETH_0_1', 'addresses'), row('ETH_NET_0_1_READONLY', 'read')]

/** The person's accounts as the origin's own `getAddresses` answers them now; `accounts` is changed by a test as the person's switches do. */
function world (accounts: readonly string[] = [MINE]) {
  const state: { accounts: readonly string[], code: 'unavailable' | 'timeout' | 'denied' | undefined } = { accounts, code: undefined }
  const made = worldOf({
    held: CONNECTED,
    call: (_code, fn) => {
      if (state.code !== undefined) throw fail(state.code, 'not now')
      return fn === 'getAddresses' ? state.accounts : null
    }
  })
  return { state, ...made } as World & { state: typeof state }
}

const chainOf = (initial: number) => {
  const state = { current: initial, failing: false }
  return { state, chain: async (): Promise<number> => { if (state.failing) throw Object.assign(new Error('not now'), { code: 'unavailable' }); return state.current } }
}

async function watched (told: unknown, at: ReturnType<typeof world>, chain: ReturnType<typeof chainOf> = chainOf(1)) {
  return await handlerOf({ chain: chain.chain }).watch(ORIGIN, told, at.tools)
}

describe('what a page is owed', () => {
  it('starts from what it finds: a page that was told nothing is owed nothing, and is told what is there', async () => {
    expect(await watched(null, world(), chainOf(SEPOLIA))).toEqual({ events: [], told: { accounts: [MINE], chain: SEPOLIA } })
  })

  it('owes accountsChanged with the new list when the origin goes from no account to one, and no connect, which is about the chain', async () => {
    const owed = await watched({ accounts: [] }, world(), chainOf(SEPOLIA))
    expect(owed?.events).toEqual([{ name: 'accountsChanged', value: [MINE] }])
  })

  it('owes accountsChanged([]) when the connection is turned off, and nothing more while an Account still answers', async () => {
    const at = world()
    at.held.delete(row('ETH_0_1', 'addresses'))
    at.state.code = 'denied'
    expect((await watched({ accounts: [MINE], chain: 1 }, at))?.events).toEqual([{ name: 'accountsChanged', value: [] }])
  })

  it('owes accountsChanged([]) and no disconnect when no Account answers any more: the chain is still reached', async () => {
    const at = world()
    at.state.code = 'unavailable'
    expect((await watched({ accounts: [MINE], chain: 1 }, at))?.events).toEqual([{ name: 'accountsChanged', value: [] }])
  })

  it('owes disconnect with 4900 when the chain can no longer be reached, and connect with the chain when it can again, each once', async () => {
    const chain = chainOf(1)
    const read = Object.assign(async () => await chain.chain(), { unreachable: () => chain.state.failing })
    const at = handlerOf({ chain: read })
    chain.state.failing = true
    const gone = await at.watch(ORIGIN, { accounts: [MINE], chain: 1 }, world().tools)
    expect(gone?.events).toEqual([{ name: 'disconnect', value: { code: 4900, message: 'The provider is disconnected.' } }])
    expect(gone?.told).toMatchObject({ lost: true, chain: 1 })
    expect((await at.watch(ORIGIN, gone?.told, world().tools))?.events).toEqual([])
    chain.state.failing = false
    const back = await at.watch(ORIGIN, gone?.told, world().tools)
    expect(back?.events).toEqual([{ name: 'connect', value: { chainId: '0x1' } }])
    expect((await at.watch(ORIGIN, back?.told, world().tools))?.events).toEqual([])
  })

  it('owes nothing when nothing changed, and counts the same addresses in another order as a change', async () => {
    expect((await watched({ accounts: [MINE], chain: 1 }, world()))?.events).toEqual([])
    expect((await watched({ accounts: [MINE, OTHER], chain: 1 }, world([OTHER, MINE])))?.events).toEqual([{ name: 'accountsChanged', value: [OTHER, MINE] }])
  })

  it('never reports accounts that could not be read as a lost connection: the step fails and the browser asks again', async () => {
    const at = world()
    at.state.code = 'timeout'
    expect(await watched({ accounts: [MINE], chain: 1 }, at)).toBeNull()
  })

  it('owes the chain first when it moved with the accounts, as chainChanged and networkChanged', async () => {
    const owed = await watched({ accounts: [], chain: 1 }, world(), chainOf(SEPOLIA))
    expect(owed?.events).toEqual([{ name: 'chainChanged', value: '0xaa36a7' }, { name: 'networkChanged', value: '11155111' }, { name: 'accountsChanged', value: [MINE] }])
  })

  it('owes nothing for a chain it could not read, and keeps the chain the page was told', async () => {
    const chain = chainOf(SEPOLIA)
    chain.state.failing = true
    expect(await watched({ accounts: [MINE], chain: 1 }, world(), chain)).toEqual({ events: [], told: { accounts: [MINE], chain: 1 } })
  })

  it('owes a page that holds no connection no account, so it learns nothing of the wallet', async () => {
    const at = world()
    at.held.clear()
    at.state.code = 'denied'
    expect(await watched({ accounts: [], chain: 1 }, at)).toEqual({ events: [], told: { accounts: [], chain: 1 } })
    expect(at.asks).toEqual([])
  })

  it('reads the accounts as the page\'s own calls, under the page\'s grants', async () => {
    const at = world()
    await watched({ accounts: [MINE], chain: 1 }, at)
    expect(at.calls).toEqual([{ code: 'ETH_0_1', fn: 'getAddresses', args: [] }])
    expect(at.asks).toEqual([])
  })
})

describe('the tick of the door', () => {
  it('reads the chain once for every page and says nothing to any: what moved is found by watching', async () => {
    const at = world()
    expect(await handlerOf({ chain: chainOf(SEPOLIA).chain }).watch(ORIGIN, null, at.tools, 'tick')).toEqual({ events: [], told: { chain: SEPOLIA } })
    expect(at.calls).toEqual([])
  })

  it('fails while the chain is not known, so no chain is guessed', async () => {
    const chain = chainOf(1)
    chain.state.failing = true
    expect(await handlerOf({ chain: chain.chain }).watch(ORIGIN, null, world().tools, 'tick')).toBeNull()
  })
})
