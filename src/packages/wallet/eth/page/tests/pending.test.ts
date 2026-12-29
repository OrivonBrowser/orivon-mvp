// What a page that waits for a transaction is answered while the light client has not followed its block: the provider says so in the closed words `NOT_YET_WORDS`, and the door turns them
// into what a node answers for a transaction it has not seen, which a library polls again, and never into a failure it would give up on.
import { describe, expect, it } from 'vitest'
import { fail } from '../../../../../broker/errors.js'
import { NOT_YET_WORDS } from '../../../../../main/standards/page-words.js'
import { CONNECTED, HASH, MINE, handlerOf, ok, ORIGIN, refused, worldOf } from './support.js'

const PLAIN = 'no provider can answer this call now'

describe('a transaction or receipt in no block the light client follows yet', () => {
  it('is answered null for the two reads a page waits on, as a node answers a transaction it has not seen', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED, call: () => { throw fail('unavailable', NOT_YET_WORDS) } })
    for (const method of ['eth_getTransactionReceipt', 'eth_getTransactionByHash']) expect(await handle(ORIGIN, { method, params: [HASH] }, world.tools), method).toEqual(ok(null))
    expect(world.calls.map((call) => call.fn)).toEqual(['getTransactionReceipt', 'getTransaction'])
  })

  it('stays the provider being disconnected (4900) for every other read, and for these two when the provider gave no such words', async () => {
    const { handle } = handlerOf()
    const notYet = worldOf({ held: CONNECTED, call: () => { throw fail('unavailable', NOT_YET_WORDS) } })
    for (const [method, params] of [['eth_blockNumber', []], ['eth_getBalance', [MINE, 'latest']], ['eth_getBlockByNumber', ['latest', false]]] as const) {
      expect(await handle(ORIGIN, { method, params }, notYet.tools), method).toEqual(refused(4900))
    }
    const plain = worldOf({ held: CONNECTED, call: () => { throw fail('unavailable', PLAIN) } })
    for (const method of ['eth_getTransactionReceipt', 'eth_getTransactionByHash']) expect(await handle(ORIGIN, { method, params: [HASH] }, plain.tools), method).toEqual(refused(4900))
  })

  it('keeps every other refusal of these reads as it was: the connection taken back is 4100, a limit is -32005', async () => {
    const { handle } = handlerOf()
    const denied = worldOf({ held: CONNECTED, call: () => { throw fail('denied', 'gone') } })
    expect(await handle(ORIGIN, { method: 'eth_getTransactionReceipt', params: [HASH] }, denied.tools)).toEqual(refused(4100))
    const limited = worldOf({ held: CONNECTED, call: () => { throw fail('limit', 'busy') } })
    expect(await handle(ORIGIN, { method: 'eth_getTransactionByHash', params: [HASH] }, limited.tools)).toEqual(refused(-32005))
  })
})
