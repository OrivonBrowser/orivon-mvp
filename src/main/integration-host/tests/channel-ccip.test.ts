import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { InboundCall } from '../channel.js'
import { resolvesNames, withoutCcipRead } from '../channel-ccip.js'
import { ETH, NET, SITE, answersOf, callsOf, rig } from './channel-fakes.js'
import type { Rig } from './channel-fakes.js'

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }) })
afterEach(() => { vi.useRealTimers() })

const transaction = { to: '0xeeeeeeee14d718c2b47d9923deab1335e144eeee' }
const settle = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0) }

describe('what a name resolver is allowed to ask of a node', () => {
  it('is told by the codes the host provides: a code a name is looked up through makes it a resolver, and nothing else does', () => {
    expect(resolvesNames(['NAMES_0_1'])).toBe(true)
    expect(resolvesNames(['PROTOCOL_0_1', 'NAMES_0_3'])).toBe(true)
    expect(resolvesNames(['BTC_NET_0_1', 'PROTOCOL_0_1', 'NAMES_PAY_0_1', 'NAMES_OWNER_0_1'])).toBe(false)
    expect(resolvesNames([])).toBe(false)
  })

  it('keeps the option as it was asked only when the caller may follow lookups and named ccipRead true, and is false in every other case', () => {
    const asked = (given: unknown, follows: boolean): readonly unknown[] => withoutCcipRead(ETH, 'call', given === undefined ? [transaction] : [transaction, '0x10', given], follows)
    expect(asked({ ccipRead: true }, true)).toEqual([transaction, '0x10', { ccipRead: true }])
    expect(asked({ ccipRead: true }, false)).toEqual([transaction, '0x10', { ccipRead: false }])
    expect(asked({}, true)).toEqual([transaction, '0x10', { ccipRead: false }])
    expect(asked({ ccipRead: 'yes' }, true)).toEqual([transaction, '0x10', { ccipRead: false }])
    expect(asked(undefined, true)).toEqual([transaction, 'latest', { ccipRead: false }])
    expect(withoutCcipRead('BTC_NET_0_1', 'call', [transaction, '0x10', { ccipRead: true }], true)).toEqual([transaction, '0x10', { ccipRead: true }])
  })
})

function inbound (): InboundCall {
  const deadlineAt = Date.now() + 10_000
  return { code: NET, fn: 'getBlockHeight', args: [], depth: 1, deadlineAt, signal: new AbortController().signal, serves: { caller: SITE, depth: 1, deadlineAt } }
}

async function serving (r: Rig): Promise<number> {
  const settled = r.channel.call(inbound())
  settled.catch(() => {})
  await settle()
  return callsOf(r.sent).at(-1)?.id ?? 0
}

async function ask (r: Rig, id: number, parent?: number): Promise<void> {
  r.channel.receive({ type: 'call-code', id, code: ETH, fn: 'call', args: [transaction, '0x10', { ccipRead: true }], ...(parent === undefined ? {} : { serving: parent }) })
  await settle()
}

describe('a host that asks the node to follow a lookup', () => {
  const resolver = { provides: [NET, 'NAMES_0_1'], uses: [NET, ETH] }

  it('is handed what a name resolver of a carried package asked while it answers a call, and false when it asks on its own behalf', async () => {
    const r = rig({ eth: true, carried: true, declared: resolver })
    r.answerWith(() => ({ data: null, revert: null, offchainLookup: new Uint8Array([1]) }))
    await ask(r, 10, await serving(r))
    await ask(r, 11)
    expect(r.seen.map((seen) => seen.args)).toEqual([[transaction, '0x10', { ccipRead: true }], [transaction, '0x10', { ccipRead: false }]])
    expect(answersOf(r.sent).map((answer) => answer.ok)).toEqual([true, true])
  })

  it('is handed false when an installed resolver with the same codes asks, whatever it names', async () => {
    const r = rig({ eth: true, declared: resolver })
    await ask(r, 10, await serving(r))
    expect(r.seen.map((seen) => seen.args)).toEqual([[transaction, '0x10', { ccipRead: false }]])
  })

  it('is handed false when it is no name resolver, carried or not, whoever it answers', async () => {
    const carried = rig({ eth: true, carried: true })
    await ask(carried, 10, await serving(carried))
    const installed = rig({ eth: true })
    await ask(installed, 10, await serving(installed))
    expect([...carried.seen, ...installed.seen].map((seen) => seen.args)).toEqual([[transaction, '0x10', { ccipRead: false }], [transaction, '0x10', { ccipRead: false }]])
  })
})
