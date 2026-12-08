// What the node page answers of the names that change, a block and the providers of a content id: what a call is refused before the node is asked, and how a name's record is proved.
import { describe, expect, it, vi } from 'vitest'
import { memorySequenceStore } from '../../../../protocols/ipfs/ipns.js'
import type { KeepDeps } from '../keep.js'
import { createNamedReads } from '../named-reads.js'

const SPACE = 'a'.repeat(43)
const CID = 'bafybeihcf4aj4uxd2b4jbficn5muluuhxsnrdx7dmc4lapadwzygbwtqky'
const KEY = 'k51qzi5uqu5dgtwmsgn9hnlo4oj2zkg6dealewvsaq9h9gwd454si59i0vpl0s'

function reads (send: KeepDeps['send'] = vi.fn(async () => new Response('', { status: 200 }))) {
  const mount = vi.fn()
  const node = { endpoint: 'http://localhost:1', send, readBack: { mount: vi.fn() }, pinTurns: {} } as unknown as KeepDeps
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

  it('does not follow a name whose record points through another name', async () => {
    const { named, mount } = reads()
    mount.mockResolvedValue({ pointers: [{ step: 'ipns-record', key: KEY, sequence: 1n, target: '/ipns/other' }], root: undefined })
    expect(await named.resolve(SPACE, KEY)).toMatchObject({ ok: false, failure: 'unavailable' })
  })

  it('answers the content id and the sequence of a record that names content, mounted in the site\'s space', async () => {
    const { named, mount } = reads()
    mount.mockResolvedValue({ pointers: [{ step: 'ipns-record', key: KEY, sequence: 7n, target: `/ipfs/${CID}` }], root: { kind: 'ipfs', cid: CID } })
    expect(await named.resolve(SPACE, KEY)).toEqual({ ok: true, cid: CID, sequence: 7 })
    expect((mount.mock.calls[0] as unknown[])[3]).toBe(SPACE)
  })
})
