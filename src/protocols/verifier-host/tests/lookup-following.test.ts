import { describe, expect, it, vi } from 'vitest'
import type { Hex } from 'viem'
import { ResolutionError } from '../../resolution/records.js'
import type { Eip1193Provider, Eip1193Request } from '../../resolution/eth-net-selection.js'
import { causes } from '../../resolution/eth-call.js'
import { CONTRACT, ENDLESS_CALL, GATEWAY_ANSWER, LOOKUP_CALL, PLAIN_CALL, REVERTING_CALL, REVERT_DATA, ethRpcHandler } from '../../../../test/support/eth-rpc-fixture.ts'
import { EgressRefused } from '../egress.js'
import { MAX_CALL_LOOKUPS, followingLookups, lightClientEntry, lightClientOnly } from '../lookup-following.js'

const BLOCK = '0x100'

/** The fixture chain as a light client in this process serves it: a revert reaches the caller as the `{ code: 3, data }` error Helios's errors become. */
function chain (): Eip1193Provider & { readonly asked: Eip1193Request[] } {
  const asked: Eip1193Request[] = []
  return {
    asked,
    request: async (request) => {
      asked.push(request)
      const reply = ethRpcHandler({ method: request.method, params: request.params as unknown[] ?? [] })
      if ('error' in reply) throw Object.assign(new Error('execution reverted'), reply.error)
      return reply.result
    }
  }
}

const call = (data: Hex): unknown[] => [{ to: CONTRACT, data }, BLOCK]
const follow = (data: Hex, extra: Partial<Eip1193Request> = {}): Eip1193Request => ({ method: 'eth_call', params: call(data), ccipRead: true, ...extra })
const gateway = (): ReturnType<typeof vi.fn<() => Promise<Hex>>> => vi.fn(async (): Promise<Hex> => GATEWAY_ANSWER)

describe('followingLookups', () => {
  it('follows the lookup a call told to follow comes to, and answers what the callback answers, at the block the call named', async () => {
    const node = chain()
    const request = gateway()
    const answer = await followingLookups(node, request).request(follow(LOOKUP_CALL))
    expect(answer).toBe(GATEWAY_ANSWER)
    expect(request).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ urls: ['https://gateway.example/{sender}/{data}.json'], data: '0x1234' }), expect.any(AbortSignal))
    expect(node.asked.map((each) => (each.params as unknown[])[1])).toEqual([BLOCK, BLOCK])
  })

  it('sends a call told not to follow to the node as it is, and a call that needs a lookup reverts with its data', async () => {
    const node = chain()
    const request = gateway()
    const error = await followingLookups(node, request).request({ method: 'eth_call', params: call(LOOKUP_CALL), ccipRead: false }).catch((reason: unknown) => reason)
    expect(error).toMatchObject({ code: 3, data: expect.stringMatching(/^0x556f1830/) })
    expect(request).not.toHaveBeenCalled()
    expect(node.asked).toHaveLength(1)
    expect(node.asked[0]?.ccipRead).toBe(false)
  })

  it('sends every other request to the node as it is, whatever it says about lookups', async () => {
    const node = chain()
    const request = gateway()
    await followingLookups(node, request).request({ method: 'eth_getBlockByNumber', params: ['latest', false], ccipRead: true })
    await followingLookups(node, request).request({ method: 'eth_call', params: call(PLAIN_CALL) })
    expect(node.asked.map((each) => each.method)).toEqual(['eth_getBlockByNumber', 'eth_call'])
    expect(request).not.toHaveBeenCalled()
  })

  it('reads a revert that is not a lookup as a JSON-RPC server reports it', async () => {
    const error = await followingLookups(chain(), gateway()).request(follow(REVERTING_CALL)).catch((reason: unknown) => reason)
    expect(error).toMatchObject({ code: 3, data: REVERT_DATA })
  })

  it('holds a call that keeps asking for lookups to the cap, and refuses the next', async () => {
    const request = gateway()
    const error = await followingLookups(chain(), request).request(follow(ENDLESS_CALL)).catch((reason: unknown) => reason)
    expect(request).toHaveBeenCalledTimes(MAX_CALL_LOOKUPS)
    const refusal = causes(error).find((each) => each instanceof EgressRefused)
    expect(refusal).toMatchObject({ message: `more than ${String(MAX_CALL_LOOKUPS)} offchain lookups for one call` })
  })

  it('lets a caller that bounds the lookups itself ask before each, and end each when it ends', async () => {
    const events: string[] = []
    const onLookup = (urls: readonly string[]): (() => void) => {
      events.push(`before ${urls[0] ?? ''}`)
      return () => { events.push('after') }
    }
    const request = gateway()
    await followingLookups(chain(), request).request(follow(LOOKUP_CALL, { onLookup }))
    expect(events).toEqual(['before https://gateway.example/{sender}/{data}.json', 'after'])
  })

  it('stops at a lookup its caller refuses, without asking the gateway, and says why', async () => {
    const request = gateway()
    const onLookup = (): (() => void) => { throw new Error('more than 20 offchain queries for one name') }
    const error = await followingLookups(chain(), request).request(follow(LOOKUP_CALL, { onLookup })).catch((reason: unknown) => reason)
    expect(request).not.toHaveBeenCalled()
    expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).toContain('more than 20 offchain queries')
  })

  it('does not turn a gateway that failed into a revert', async () => {
    const failing = vi.fn(async (): Promise<Hex> => { throw new Error('no offchain gateway answered') })
    const error = await followingLookups(chain(), failing).request(follow(LOOKUP_CALL)).catch((reason: unknown) => reason)
    expect(error).not.toMatchObject({ code: 3 })
    expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).toContain('no offchain gateway answered')
  })

  it('passes the call\'s own signal to the gateway request, so a cancelled load ends the lookup', async () => {
    const seen: AbortSignal[] = []
    const request = vi.fn(async (_parameters: unknown, signal: AbortSignal): Promise<Hex> => {
      seen.push(signal)
      return await new Promise<Hex>((_resolve, reject) => { signal.addEventListener('abort', () => { reject(new Error('aborted')) }, { once: true }) })
    })
    const cancelled = new AbortController()
    const pending = followingLookups(chain(), request).request(follow(LOOKUP_CALL, { signal: cancelled.signal })).catch((reason: unknown) => reason)
    await vi.waitFor(() => { expect(seen).toHaveLength(1) })
    cancelled.abort()
    expect(await pending).toBeInstanceOf(Error)
    expect(seen[0]).toBe(cancelled.signal)
  })

  it('does not follow a call that names no block it can pin the lookup to', async () => {
    const request = gateway()
    const error = await followingLookups(chain(), request).request({ method: 'eth_call', params: [{ to: CONTRACT, data: LOOKUP_CALL }, 'latest'], ccipRead: true }).catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(ResolutionError)
    expect(request).not.toHaveBeenCalled()
  })
})

describe('the light client as a node of the person\'s order', () => {
  it('proves its answers, and follows an offchain lookup in one call told to', () => {
    expect(lightClientEntry(chain(), gateway())).toMatchObject({ id: 'helios', proven: true, followsOffchain: 'whole-call' })
  })

  it('is the only node of a selection of its own', () => {
    expect(lightClientOnly(chain(), gateway())({ host: 'bisq.eth' }).map((entry) => entry.id)).toEqual(['helios'])
  })
})
