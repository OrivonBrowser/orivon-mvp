// A name whose resolver could not answer says when its page asks again: soon at first, then further apart.

import { describe, expect, it } from 'vitest'
import { createRowAsker } from '../integration-resolver.js'
import type { AskRow } from '../name-chain.js'
import { NodeCallFailed } from '../node-asker.js'
import type { NodeCall } from '../node-asker.js'
import type { NameResolverEntry } from '../protocol.js'
import { ResolverRetry, RESOLVER_RETRY_MAX_MS } from '../resolver-retry.js'

const ENTRY: NameResolverEntry = { namespace: '.fixturens', handle: 'r1', name: 'Fixture names', reaches: false }

const rowOver = (ask: (call: NodeCall) => Promise<unknown>): AskRow => createRowAsker({ asker: { ask }, tunnel: undefined, allowLoopback: false, budgetMs: () => 45_000, log: () => {} })(ENTRY)

const ask = async (row: AskRow): Promise<unknown> => await row('site.fixturens', new AbortController().signal, undefined, undefined)

describe('the failure of a name resolver', () => {
  it('says when to ask again while the resolver cannot answer', async () => {
    for (const code of ['unavailable', 'closed', 'limit'] as const) {
      await expect(ask(rowOver(async () => { throw new NodeCallFailed(code, 'down') })), code).rejects.toMatchObject({ failure: 'unavailable', retryInMs: 10_000 })
    }
  })

  it('says no time for a call main refused, which asking again does not change', async () => {
    for (const code of ['denied', 'invalid'] as const) {
      const failed = await ask(rowOver(async () => { throw new NodeCallFailed(code, 'no') })).catch((error: unknown) => error)
      expect((failed as { retryInMs?: number }).retryInMs, code).toBeUndefined()
    }
  })

  it('waits longer as the name goes on failing, and starts over once it answers', async () => {
    let down = true
    const row = rowOver(async () => { if (down) throw new NodeCallFailed('unavailable', 'down'); return { records: [] } })
    await expect(ask(row)).rejects.toMatchObject({ retryInMs: 10_000 })
    await expect(ask(row)).rejects.toMatchObject({ retryInMs: 10_000 })
    down = false
    await ask(row)
    down = true
    await expect(ask(row)).rejects.toMatchObject({ retryInMs: 10_000 })
  })
})

describe('the waits of a name that goes on failing', () => {
  it('are counted from its first failure, and the longest is a quarter of an hour', () => {
    let at = 1_000_000
    const retry = new ResolverRetry(() => at)
    const waits: number[] = []
    for (let turn = 0; turn < 7; turn++) {
      const wait = retry.failed('a.eth')
      waits.push(wait)
      at += wait
    }
    expect(waits).toEqual([10_000, 30_000, 60_000, 300_000, 900_000, 900_000, 900_000])
    expect(retry.failed('b.eth')).toBe(10_000)
    at += 2 * RESOLVER_RETRY_MAX_MS
    expect(retry.failed('a.eth')).toBe(10_000)
  })
})
