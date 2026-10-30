import { describe, expect, it, vi } from 'vitest'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import { createPublisherReader } from '../publisher-reader.js'

const OWNER = `0x${'ab'.repeat(20)}`
const proven = (over: Partial<Extract<HostReplies['name-owner'], { ok: true }>> = {}): HostReplies['name-owner'] =>
  ({ ok: true, owner: OWNER, wrapped: false, ipnsKey: null, provenance: { by: 'Helios', proven: true, block: 20_000_000 }, ...over })

const reader = (reply: HostReplies['name-owner'] | Error) => {
  const nameOwner = vi.fn(async () => { if (reply instanceof Error) throw reply; return reply })
  return { read: createPublisherReader({ nameOwner }), nameOwner }
}

describe('who publishes a site, as far as this build can tell', () => {
  it('is the owner and the key the verifier proved for a .eth name', async () => {
    const { read, nameOwner } = reader(proven({ ipnsKey: 'k51abc' }))
    expect(await read('https://bisq.eth')).toEqual({ ok: true, publisher: { kind: 'ens', owner: OWNER, key: 'k51abc' }, block: 20_000_000 })
    expect(nameOwner).toHaveBeenCalledWith('https://bisq.eth', 'bisq.eth', expect.any(Number), undefined)
  })

  it('leaves the key out when the name names none', async () => {
    expect(await reader(proven()).read('https://bisq.eth')).toMatchObject({ ok: true, publisher: { kind: 'ens', owner: OWNER } })
    expect((await reader(proven()).read('https://bisq.eth') as { publisher: object }).publisher).not.toHaveProperty('key')
  })

  it('is no answer when the verifier did not prove it, whatever it said', async () => {
    const result = await reader(proven({ provenance: { by: 'a public node', proven: false } })).read('https://bisq.eth')
    expect(result).toMatchObject({ ok: false, reason: expect.stringContaining('not proven') })
  })

  it('is no answer when the verifier refused or failed', async () => {
    expect(await reader({ ok: false, failure: 'unavailable', reason: 'no node answered' }).read('https://bisq.eth')).toEqual({ ok: false, reason: 'no node answered' })
    expect(await reader(new Error('the verifier is not running')).read('https://bisq.eth')).toEqual({ ok: false, reason: 'the verifier is not running' })
  })

  it('is fixed for an address that is its own content, and asks nobody', async () => {
    const { read, nameOwner } = reader(proven())
    expect(await read('ipfs://bafyexamplecid')).toEqual({ ok: true, publisher: { kind: 'fixed' } })
    expect(await read('ipns://k51abc')).toEqual({ ok: true, publisher: { kind: 'fixed' } })
    expect(nameOwner).not.toHaveBeenCalled()
  })

  it('cannot be observed for any other address, and asks nobody', async () => {
    const { read, nameOwner } = reader(proven())
    expect(await read('https://example.com')).toEqual({ ok: true, publisher: { kind: 'unobservable' } })
    expect(await read('http://127.0.0.1:8080')).toEqual({ ok: true, publisher: { kind: 'unobservable' } })
    expect(nameOwner).not.toHaveBeenCalled()
  })

  it('is no answer for text that is not an address', async () => {
    expect(await reader(proven()).read('not an address')).toMatchObject({ ok: false })
  })
})
