import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { createCheckedReader } from '../checked-bytes.js'

const bytes = new TextEncoder().encode('the node')
const pin = { name: 'swarm-node.js', bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
const digest = async (value: Uint8Array): Promise<ArrayBuffer> => new Uint8Array(createHash('sha256').update(value).digest()).buffer

describe('the node\'s files as the page reads them', () => {
  it('gives the bytes of a pinned file that hash to the pin', async () => {
    expect(await createCheckedReader([pin], async () => bytes, digest)('swarm-node.js')).toEqual(bytes)
  })

  it.each(['other.wasm', '../swarm-node.js', 'a/swarm-node.js', '', 'swarm-node.js\0'])('refuses %j, which the build does not pin, without fetching it', async (file) => {
    let fetched = 0
    await expect(createCheckedReader([pin], async () => { fetched += 1; return bytes }, digest)(file)).rejects.toThrow(/does not pin/)
    expect(fetched).toBe(0)
  })

  it('refuses a file whose size or bytes differ from the pin', async () => {
    await expect(createCheckedReader([pin], async () => new TextEncoder().encode('the nodf'), digest)('swarm-node.js')).rejects.toThrow(/not the file this build pins/)
    await expect(createCheckedReader([pin], async () => new TextEncoder().encode('the node!'), digest)('swarm-node.js')).rejects.toThrow(/not the file this build pins/)
  })
})
