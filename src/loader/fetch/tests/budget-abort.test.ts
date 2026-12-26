import { describe, expect, it, vi } from 'vitest'
import { ByteBudget, fetchWithBudget } from '../budget.js'
import type { Fetch } from '../budget.js'
import { stubFetch, utf8 } from '../../tests/test-helpers.js'
import type { RouteSpec } from '../../tests/test-helpers.js'

// A request whose body is not read to its end is aborted: cancelling the stream alone leaves the transfer running.

const URL_ = 'https://app.example.com/a.bin'

async function run (spec: RouteSpec, onChunk: () => Promise<void> = async () => {}, conditional?: Record<string, string>): Promise<boolean> {
  const inner = stubFetch({ [URL_]: spec })
  let seen: AbortSignal | undefined
  const fetchFn: Fetch = async (url, pinned, signal, headers) => { seen = signal; return await inner(url, pinned, signal, headers) }
  await fetchWithBudget(fetchFn, URL_, [], 8, new ByteBudget(8), 'asset a', new AbortController().signal, onChunk, conditional)
  return seen?.aborted === true
}

describe('fetchWithBudget aborts a request it lets go', () => {
  it('when the declared length is over the cap', async () => {
    expect(await run({ body: utf8('x'), headers: { 'content-length': '999' } })).toBe(true)
  })

  it('when the body grows past the cap', async () => {
    expect(await run({ body: utf8('0123456789') })).toBe(true)
  })

  it('when the answer is an error status', async () => {
    expect(await run({ body: utf8('gone'), status: 404 })).toBe(true)
  })

  it('when the bytes cannot be written', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await run({ body: utf8('abc') }, async () => { throw new Error('ENOSPC') })).toBe(true)
    vi.restoreAllMocks()
  })

  it('but not one it read to its end, or one answered 304', async () => {
    expect(await run({ body: utf8('abc') })).toBe(false)
    expect(await run({ body: utf8(''), status: 304 }, undefined, { 'If-None-Match': '"a"' })).toBe(false)
  })
})
