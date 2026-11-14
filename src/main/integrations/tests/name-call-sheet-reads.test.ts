import { describe, expect, it } from 'vitest'
import type { ProvenRead, ProvenReadOptions } from '../../standards/builtin-providers/eth-net.js'
import { callContract, openReading, readContract } from '../name-call-reads.js'
import type { NameChain } from '../name-call-reads.js'
import { REGISTRY, describing, nodeOver, plain } from './name-call-world.js'

const held = plain()
const entry = describing(held)
const DATA = Uint8Array.from([1, 2, 3, 4])
const ANSWER = Uint8Array.from([9, 9])
const CALLER = 'internal:wallet'

type Read = (fn: string, args: readonly unknown[], options: ProvenReadOptions) => Promise<ProvenRead>

function opened (provenRead: Read, over: { readonly deadlineMs?: number, readonly signal?: AbortSignal } = {}) {
  const chain: NameChain = { provenRead, ...(over.deadlineMs === undefined ? {} : { deadlineMs: over.deadlineMs }) }
  return openReading(chain, 'https://site.example', { caller: CALLER, ...(over.signal === undefined ? {} : { signal: over.signal }) })
}

const calling = (value: unknown, proven = true): Read => async () => ({ value, proven, block: 100 })

describe('the view call a signing sheet makes of a declared contract', () => {
  it('asks for the newest block with the offchain lookup unfollowed, as the browser and for the site, and keeps whether the answer was proven', async () => {
    const seen: Array<{ fn: string, args: readonly unknown[], options: ProvenReadOptions }> = []
    const { reading, close } = opened(async (fn, args, options) => {
      seen.push({ fn, args, options })
      return { value: { data: ANSWER, revert: null, offchainLookup: null }, proven: false, block: 100 }
    })
    expect(await callContract(entry, DATA, reading)).toEqual({ data: ANSWER, proven: false })
    close()
    expect(seen).toHaveLength(1)
    expect(seen[0]?.fn).toBe('call')
    expect(seen[0]?.args).toEqual([{ to: REGISTRY, data: DATA }, 'latest', { ccipRead: false }])
    expect(seen[0]?.options).toMatchObject({ caller: CALLER, onBehalfOf: 'https://site.example' })
  })

  it('is nothing for a revert, an offchain lookup, a refusal and a chain the browser runs no node for', async () => {
    for (const value of [{ data: null, revert: Uint8Array.from([1]), offchainLookup: null }, { data: null, revert: null, offchainLookup: Uint8Array.from([1]) }]) {
      const { reading, close } = opened(calling(value))
      expect(await callContract(entry, DATA, reading)).toBeUndefined()
      close()
    }
    const refused = opened(async () => { throw new Error('no provider can answer this call now') })
    expect(await callContract(entry, DATA, refused.reading)).toBeUndefined()
    refused.close()
    const elsewhere = opened(calling({ data: ANSWER, revert: null, offchainLookup: null }))
    expect(await callContract({ ...entry, chainId: 31337 }, DATA, elsewhere.reading)).toBeUndefined()
    elsewhere.close()
  })
})

describe('the code a signing sheet reads of a declared contract', () => {
  it('leaves out what the light client did not prove unless it is asked to keep it, and then says it did not', async () => {
    const node = nodeOver({ [REGISTRY]: held }, false)
    const strict = opened(node.read)
    expect((await readContract(entry, strict.reading)).reads.code).toBeUndefined()
    strict.close()
    const lenient = opened(node.read)
    const kept = await readContract(entry, lenient.reading, true)
    lenient.close()
    expect(kept.proven).toBe(false)
    expect(kept.reads.code).toEqual(held.code)
  })

  it('says every answer was proven when each was', async () => {
    const proven = opened(nodeOver({ [REGISTRY]: held }).read)
    const kept = await readContract(entry, proven.reading, true)
    proven.close()
    expect(kept.proven).toBe(true)
    expect(kept.reads.code).toEqual(held.code)
  })
})

describe('the one deadline of the reads of a signing sheet', () => {
  it('ends the reads when the call no longer waits, and when the time is up', async () => {
    const silent: Read = async () => await new Promise<ProvenRead>(() => {})
    const abort = new AbortController()
    const waiting = opened(silent, { signal: abort.signal })
    const ended = readContract(entry, waiting.reading, true)
    abort.abort()
    expect((await ended).reads).toEqual({})
    waiting.close()
    const late = opened(silent, { deadlineMs: 20 })
    const began = Date.now()
    expect((await readContract(entry, late.reading, true)).reads).toEqual({})
    late.close()
    expect(Date.now() - began).toBeLessThan(2_000)
  })
})
