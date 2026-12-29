// What the node page answers of the names that change, a block and the providers of a content id: what a call is refused before the node is asked, and how a name's record is proved.
import { describe, expect, it, vi } from 'vitest'
import { memorySequenceStore } from '../../library/ipns.js'
import type { KeepDeps } from '../keep.js'
import { createNamedReads } from '../named-reads.js'
import { ipnsKey } from '../../../../protocols/resolution/tests/content-pointers.test-helpers.js'

const SPACE = 'a'.repeat(43)
const CID = 'bafybeihcf4aj4uxd2b4jbficn5muluuhxsnrdx7dmc4lapadwzygbwtqky'
const KEY = 'k51qzi5uqu5dgtwmsgn9hnlo4oj2zkg6dealewvsaq9h9gwd454si59i0vpl0s'
/** The chain a mount of a key reports: the address the page typed, and then the DNSLink hops the gatherer followed from it; the signed records of the keys it followed are `records`. */
const typed = { step: 'contenthash', name: KEY, pointer: ipnsKey(KEY), provenance: { via: 'address' } } as const
const record = (target: string) => ({ step: 'ipns-record', key: KEY, sequence: 7n, target }) as const

function reads (send: KeepDeps['send'] = vi.fn(async () => new Response('', { status: 200 }))) {
  const mount = vi.fn()
  const node = { endpoint: 'http://localhost:1', send, readBack: { mount: vi.fn() } } as unknown as KeepDeps
  return { named: createNamedReads({ node, reader: { mount } as never, sequences: memorySequenceStore() }), mount, send }
}

describe('the reads of names, blocks and providers', () => {
  it('refuses a DNS name and a name that is not a key as spelled, without mounting anything', async () => {
    const { named, mount } = reads()
    for (const name of ['example.com', 'not a key', '', KEY.toUpperCase()]) {
      expect(await named.resolve(SPACE, name), name).toMatchObject({ ok: false, failure: 'refused' })
      expect(await named.nameGet(SPACE, name, undefined, 1024), name).toMatchObject({ ok: false, failure: 'refused' })
      expect(await named.nameRecord(SPACE, name), name).toMatchObject({ ok: false, failure: 'refused' })
    }
    expect(mount).not.toHaveBeenCalled()
  })

  it('refuses a read outside a site\'s space, a path that leaves the content and a limit past the bound', async () => {
    const { named, mount } = reads()
    expect(await named.nameGet('not a space', KEY, undefined, 1024)).toMatchObject({ failure: 'refused' })
    expect(await named.nameGet(SPACE, KEY, '../x', 1024)).toMatchObject({ failure: 'refused' })
    expect(await named.nameGet(SPACE, KEY, undefined, 0)).toMatchObject({ failure: 'refused' })
    expect(mount).not.toHaveBeenCalled()
  })

  it('refuses a block of a content id it cannot spell and a lookup of providers asked for outside its bounds, and asks the node nothing', async () => {
    const { named, send } = reads()
    expect(await named.block(SPACE, 'not a content id', false)).toMatchObject({ failure: 'refused' })
    expect(await named.providers(SPACE, 'not a content id', 8_000, 20)).toMatchObject({ failure: 'refused' })
    expect(await named.providers(SPACE, CID, 8_000, 0)).toMatchObject({ failure: 'refused' })
    expect(await named.providers(SPACE, CID, 10, 20)).toMatchObject({ failure: 'refused' })
    expect(send).not.toHaveBeenCalled()
  })

  it('runs eight block reads of a site at once, and sixteen of the computer', async () => {
    let open = 0
    let peak = 0
    const release: Array<() => void> = []
    const send = vi.fn(async (url: string) => {
      if (!url.includes('/ipfs/')) return new Response('', { status: 200 })
      peak = Math.max(peak, ++open)
      await new Promise<void>((resolve) => { release.push(resolve) })
      open--
      return new Response('', { status: 404 })
    })
    const { named } = reads(send as never)
    const asked = (space: string, count: number) => Array.from({ length: count }, async () => await named.block(space, CID, false))
    const running = asked(SPACE, 20)
    await vi.waitFor(() => { expect(release.length).toBe(8) })
    const others = [...asked('b'.repeat(43), 20), ...asked('c'.repeat(43), 20)]
    await vi.waitFor(() => { expect(release.length).toBe(16) })
    expect(peak).toBe(16)
    const free = setInterval(() => { for (const each of release.splice(0)) each() }, 1)
    await Promise.all([...running, ...others])
    clearInterval(free)
  })

  it('does not follow a name whose record points through another name', async () => {
    const { named: reader, mount } = reads()
    mount.mockResolvedValue({ pointers: [typed], records: [record('/ipns/other')], root: undefined })
    expect(await reader.resolve(SPACE, KEY)).toMatchObject({ ok: false, failure: 'unavailable' })
  })

  it('does not answer a name whose mount followed no signed record of the key', async () => {
    const { named: reader, mount } = reads()
    mount.mockResolvedValue({ pointers: [typed], records: [], root: { kind: 'ipfs', cid: CID } })
    expect(await reader.resolve(SPACE, KEY)).toMatchObject({ ok: false, failure: 'unverifiable' })
    expect(await reader.nameGet(SPACE, KEY, undefined, 1024)).toMatchObject({ ok: false, failure: 'unverifiable' })
  })

  it('does not answer a name whose chain went through DNS, which anyone on the network path could forge', async () => {
    const { named: reader, mount } = reads()
    mount.mockResolvedValue({ pointers: [typed, { step: 'dnslink', domain: 'example.org', target: `/ipfs/${CID}` }], records: [record(`/ipfs/${CID}`)], root: { kind: 'ipfs', cid: CID } })
    expect(await reader.resolve(SPACE, KEY)).toMatchObject({ ok: false, failure: 'unavailable' })
  })

  it('answers the content id and the sequence of a record that names content, mounted in the site\'s space', async () => {
    const { named: reader, mount } = reads()
    mount.mockResolvedValue({ pointers: [typed], records: [record(`/ipfs/${CID}`)], root: { kind: 'ipfs', cid: CID } })
    expect(await reader.resolve(SPACE, KEY)).toEqual({ ok: true, cid: CID, sequence: 7 })
    expect((mount.mock.calls[0] as unknown[])[3]).toBe(SPACE)
  })
})
