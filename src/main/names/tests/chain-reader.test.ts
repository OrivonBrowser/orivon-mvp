import { describe, expect, it } from 'vitest'
import { chainReader, readMs } from '../chain-reader.js'
import type { ChainReaderDeps } from '../chain-reader.js'
import type { ProvenRead } from '../../standards/builtin-providers/eth-net.js'

const TO = '0x1111111111111111111111111111111111111111' as const
const DATA = '0xabcd' as const
const answered = (block: number | undefined): ProvenRead => ({ value: { data: Uint8Array.of(1), revert: null, offchainLookup: null }, proven: true, ...(block === undefined ? {} : { block }) })

/** A reader over a node whose newest verified block moves by one at each read it answers, recording the block each call asked for. */
function chain (blocks: Array<number | undefined> = [], fail: number[] = []): { readonly deps: ChainReaderDeps, readonly asked: unknown[] } {
  const asked: unknown[] = []
  let next = 500
  const deps: ChainReaderDeps = {
    async provenRead (_fn, args) {
      const at = asked.length
      asked.push(args[1])
      if (fail.includes(at)) throw new Error('no answer')
      return answered(blocks.length > at ? blocks[at] : next++)
    },
    now: () => 0, root: 'https://site.example', deadlineAt: 60_000, signal: new AbortController().signal
  }
  return { deps, asked }
}

describe('the reads of one judgement', () => {
  it('ask the newest block for the first, and the block it was answered at for every other, though the chain moved on', async () => {
    const { deps, asked } = chain()
    const read = chainReader(deps)
    expect((await read({ to: TO, data: DATA })).block).toBe(500)
    expect((await read({ to: TO, data: DATA })).block).toBe(501)
    await read({ to: TO, data: DATA })
    expect(asked).toEqual(['latest', '0x1f4', '0x1f4'])
  })

  it('start again at the newest block for a reader made later', async () => {
    const { deps, asked } = chain()
    await chainReader(deps)({ to: TO, data: DATA })
    await chainReader(deps)({ to: TO, data: DATA })
    expect(asked).toEqual(['latest', 'latest'])
  })

  it('keep asking for the newest block while no answer said which block it was', async () => {
    const { deps, asked } = chain([undefined, undefined, 600])
    const read = chainReader(deps)
    for (let i = 0; i < 4; i += 1) await read({ to: TO, data: DATA })
    expect(asked).toEqual(['latest', 'latest', 'latest', '0x258'])
  })

  it('do not pin to a read that could not be made', async () => {
    const { deps, asked } = chain([], [0])
    const read = chainReader(deps)
    await expect(read({ to: TO, data: DATA })).rejects.toThrow('no answer')
    await read({ to: TO, data: DATA })
    await read({ to: TO, data: DATA })
    expect(asked).toEqual(['latest', 'latest', '0x1f4'])
  })

  it('wait for the first answer when a second is asked at once, so both are one state', async () => {
    const asked: unknown[] = []
    const release: Array<() => void> = []
    const deps: ChainReaderDeps = {
      async provenRead (_fn, args) {
        asked.push(args[1])
        await new Promise<void>((resolve) => { release.push(resolve) })
        return answered(700)
      },
      now: () => 0, root: 'https://site.example', deadlineAt: 60_000, signal: new AbortController().signal
    }
    const read = chainReader(deps)
    const both = Promise.all([read({ to: TO, data: DATA }), read({ to: TO, data: DATA })])
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(asked).toEqual(['latest'])
    release[0]?.()
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(asked).toEqual(['latest', '0x2bc'])
    release[1]?.()
    await both
  })

  it('pass the account a call is made as, and leave an offchain lookup unfollowed', async () => {
    const seen: unknown[][] = []
    const deps: ChainReaderDeps = {
      async provenRead (_fn, args) {
        seen.push([...args])
        return { value: { data: null, revert: null, offchainLookup: Uint8Array.of(1) }, proven: false }
      },
      now: () => 0, root: 'https://site.example', deadlineAt: 60_000, signal: new AbortController().signal
    }
    const reply = await chainReader(deps)({ to: TO, data: DATA, from: '0x2222222222222222222222222222222222222222' })
    expect(reply).toEqual({ kind: 'lookup', proven: false })
    expect(seen[0]?.[0]).toMatchObject({ from: '0x2222222222222222222222222222222222222222' })
    expect(seen[0]?.[2]).toEqual({ ccipRead: false })
  })
})

describe('how long one read may take', () => {
  it('is what the call has left, never more than the longest a read may take, and at least one millisecond', () => {
    expect(readMs(10_000, 4_000)).toBe(6_000)
    expect(readMs(60_000, 0)).toBe(15_000)
    expect(readMs(100, 500)).toBe(1)
  })

  it('is the longest a read may take for a call that has no deadline, never an infinite wait', () => {
    expect(readMs(Number.POSITIVE_INFINITY, 1_000_000)).toBe(15_000)
  })

  it('is what every read of a judgement is asked with, for a call that has no deadline too', async () => {
    const asked: Array<number | undefined> = []
    const read = chainReader({
      provenRead: async (_fn, _args, options) => { asked.push(options.deadlineMs); return answered(500) },
      now: () => 1_000, root: 'https://site.example', deadlineAt: Number.POSITIVE_INFINITY, signal: new AbortController().signal
    })
    await read({ to: TO, data: DATA })
    expect(asked).toEqual([15_000])
  })
})
