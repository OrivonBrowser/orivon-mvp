import { describe, expect, it } from 'vitest'
import { selector } from '../../abi.js'
import { toHex } from '../../bytes.js'
import { createWeb3Client } from '../../client.js'
import { fakeChain, fakeNames } from '../../tests/chain.test-helpers.js'
import type { Contract } from '../../tests/chain.test-helpers.js'
import { open } from '../../tests/client.test-helpers.js'
import { failure } from '../../tests/synthetic.test-helpers.js'
import type { EthStorage } from '../files.js'
import { STORE, bytesOf, ethstorageOver, serverOf, setupFiles, stored } from './ethstorage-fixtures.js'
import { flatDirectory } from './flat-directory.js'

const tick = async (ms = 5): Promise<void> => await new Promise((resolve) => { setTimeout(resolve, ms) })

const whole = (pieces: readonly Uint8Array[]): Uint8Array => Uint8Array.of(...pieces.flatMap((piece) => [...piece]))

describe('a file whose first read gave up before it was whole', () => {
  it('loads on the retry without any of its 128 pieces being fetched and checked twice', async () => {
    const pieces = Array.from({ length: 128 }, (_, seed) => bytesOf(64, seed))
    const base = ethstorageOver(serverOf({ 'a.bin': pieces }))
    const requested: number[] = []
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => { release = resolve })
    const slowAfterTwenty: EthStorage = {
      enabled: () => true,
      piece: async (request, signal) => {
        requested.push(request.chunk)
        if (request.chunk >= 20) {
          await new Promise<void>((resolve, reject) => {
            signal.addEventListener('abort', () => { reject(new DOMException('aborted', 'AbortError')) }, { once: true })
            void gate.then(resolve)
          })
        }
        return await base.piece(request, signal)
      }
    }
    const setup = setupFiles({ 'a.bin': stored(pieces) }, slowAfterTwenty, { graceMs: 5_000 })
    const mount = await open(setup.client, STORE)

    const deadline = new AbortController()
    const first = failure(setup.client.read(mount, '/a.bin', '', 0, 1_048_576, { signal: deadline.signal }))
    while (requested.length < 24) await tick()
    deadline.abort()
    expect((await first).code).toBe('aborted')
    release()
    await tick(20)
    expect(requested).toHaveLength(24)

    const retry = await setup.client.read(mount, '/a.bin', '', 0, 1_048_576, { signal: new AbortController().signal })
    expect(retry.bytes).toEqual(whole(pieces))
    expect(requested).toHaveLength(128)
    expect(new Set(requested).size).toBe(128)
  })

  it('sends no request to Ethereum while no read waits, and the rest of its requests through the chain of the read that comes', async () => {
    const pieces = [bytesOf(40, 1), bytesOf(40, 2)]
    const files = { 'a.bin': stored(pieces).file }
    const sel = (signature: string): string => toHex(selector(signature))
    const seenA: string[] = []
    const seenB: string[] = []
    let reached = 0
    let open_: () => void = () => undefined
    const gate = new Promise<void>((resolve) => { open_ = resolve })
    const directoryA = flatDirectory({ files }, seenA)
    const slowOnA: Contract = async (data, call) => {
      const answer = await directoryA(data, call)
      if (toHex(data.subarray(0, 4)) === sel('getStorageMode(bytes)')) {
        reached++
        await gate
      }
      return answer
    }
    const chainA = fakeChain({ contracts: { [STORE]: slowOnA } })
    const chainB = fakeChain({ contracts: { [STORE]: flatDirectory({ files }, seenB) } })
    const ethstorage = ethstorageOver(serverOf({ 'a.bin': pieces }))
    const a = createWeb3Client({ chain: chainA, names: fakeNames({}), ethstorage, graceMs: 5_000 })
    const b = createWeb3Client({ chain: chainB, names: fakeNames({}), ethstorage, graceMs: 5_000 })
    const mount = await open(a, STORE)

    const callA = new AbortController()
    const first = failure(a.read(mount, '/a.bin', '', 0, 1000, { signal: callA.signal }))
    while (reached === 0) await tick()
    callA.abort()
    expect((await first).code).toBe('aborted')
    const sentByA = chainA.log.length
    open_()
    await tick(20)
    expect(chainA.log).toHaveLength(sentByA)
    expect(ethstorage.requests).toHaveLength(0)

    const second = await b.read(mount, '/a.bin', '', 0, 1000, { signal: new AbortController().signal })
    expect(second.bytes).toEqual(whole(pieces))
    expect(chainA.log).toHaveLength(sentByA)
    expect(seenB).toContain('size(bytes)')
    expect(seenB.filter((call) => call.startsWith('read '))).toEqual([])
    expect(seenB).not.toContain('getStorageMode(bytes)')
  })
})
