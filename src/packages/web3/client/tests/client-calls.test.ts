import { describe, expect, it } from 'vitest'
import { createWeb3Client } from '../client.js'
import { fakeChain, fakeNames } from './chain.test-helpers.js'
import type { Contract } from './chain.test-helpers.js'
import { open } from './client.test-helpers.js'
import { failure, MAIN, resourceContract, text } from './synthetic.test-helpers.js'

const NEXT = 'web3-next-chunk'

/** A body of `count` chunks of 100 bytes each, the chunk at `/c<n>` made of the letter n. */
const chunks = (count: number) => resourceContract((resource) => {
  const index = resource.length === 0 ? 1 : Number(resource[0]?.slice(1))
  return { body: String(index % 10).repeat(100), headers: index < count ? { [NEXT]: `/c${index + 1}` } : {} }
})

const tick = async (): Promise<void> => await new Promise((resolve) => { setTimeout(resolve, 5) })

describe('the reads a call makes for a body in chunks', () => {
  it('go through the chain of the call that asked for them, not the call that read the first chunk', async () => {
    const forA = fakeChain({ contracts: { [MAIN]: chunks(3) }, block: 7 })
    const forB = fakeChain({ contracts: { [MAIN]: chunks(3) }, block: 7 })
    const a = createWeb3Client({ chain: forA, names: fakeNames({}) })
    const b = createWeb3Client({ chain: forB, names: fakeNames({}) })
    const mount = await open(a, MAIN)
    await a.read(mount, '/', '', 0, 50)
    const first = forA.calls().length
    const second = await b.read(mount, '/', '', 150, 100)
    expect(text(second.bytes)).toBe('2'.repeat(50) + '3'.repeat(50))
    expect(forA.calls().length).toBe(first)
    expect(forB.calls()).toHaveLength(2)
  })

  it('stop at once when the call that asked for them is cancelled, asking for no chunk after it', async () => {
    let asked = 0
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => { release = resolve })
    const inner = chunks(6)
    const slow: Contract = async (data, call) => {
      if (data.length > 4 && ++asked === 3) await gate
      return await inner(data, call)
    }
    const client = createWeb3Client({ chain: fakeChain({ contracts: { [MAIN]: slow }, block: 7 }), names: fakeNames({}) })
    const mount = await open(client, MAIN)
    const call = new AbortController()
    const walking = failure(client.read(mount, '/', '', 0, 1000, { signal: call.signal }))
    while (asked < 3) await tick()
    call.abort()
    expect((await walking).code).toBe('aborted')
    release()
    await tick()
    expect(asked).toBe(3)
  })

  it('are not started for a call that was cancelled before it began', async () => {
    const chain = fakeChain({ contracts: { [MAIN]: chunks(3) }, block: 7 })
    const client = createWeb3Client({ chain, names: fakeNames({}) })
    const mount = await open(client, MAIN)
    await client.read(mount, '/', '', 0, 50)
    const before = chain.calls().length
    const gone = new AbortController()
    gone.abort()
    expect((await failure(client.read(mount, '/', '', 0, 1000, { signal: gone.signal }))).code).toBe('aborted')
    expect(chain.calls().length).toBe(before)
  })

  it('end when the mount is closed while a chunk is waited for', async () => {
    let asked = 0
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => { release = resolve })
    const inner = chunks(4)
    const slow: Contract = async (data, call) => {
      if (data.length > 4 && ++asked === 2) await gate
      return await inner(data, call)
    }
    const client = createWeb3Client({ chain: fakeChain({ contracts: { [MAIN]: slow }, block: 7 }), names: fakeNames({}) })
    const mount = await open(client, MAIN)
    const walking = failure(client.read(mount, '/', '', 0, 1000, { signal: new AbortController().signal }))
    while (asked < 2) await tick()
    mount.close()
    expect((await walking).code).toBe('aborted')
    release()
    await tick()
    expect(asked).toBe(2)
  })
})
