import { describe, expect, it, vi } from 'vitest'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import { isPublisher } from '../../../integrations/publisher.js'
import { createPublisherReader } from '../publisher-reader.js'

const OWNER = `0x${'ab'.repeat(20)}`
const proven = (over: Partial<Extract<HostReplies['name-owner'], { ok: true }>> = {}): HostReplies['name-owner'] =>
  ({ ok: true, owner: OWNER, wrapped: false, ipnsKey: null, registry: 'v1', entry: 'bisq.eth', provenance: { by: 'Helios', proven: true, block: 20_000_000 }, ...over })

const reader = (reply: HostReplies['name-owner'] | Error, dns: HostReplies['dnslink-values'] | Error = { ok: true, values: [] }) => {
  const nameOwner = vi.fn(async () => { if (reply instanceof Error) throw reply; return reply })
  const dnslinkValues = vi.fn(async () => { if (dns instanceof Error) throw dns; return dns })
  const noted: string[] = []
  return { read: createPublisherReader({ nameOwner, dnslinkValues, note: (line) => noted.push(line) }), nameOwner, dnslinkValues, noted }
}

const KEY = 'k51qzi5uqu5dipklqpo2uq7advlajxx5wxob0mwyqbxb5zu4htblc4bjipy834'
const OTHER = 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'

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

  it('notes which registry named the owner and which entry did, in fixed words that name no site, account or key', async () => {
    const own = reader(proven({ ipnsKey: 'k51abc' }))
    await own.read('https://bisq.eth')
    expect(own.noted).toEqual(['[integrations] publisher of a .eth name: read from ENSv1, the entry of the name itself'])
    const inherited = reader(proven({ registry: 'v2', entry: 'example.eth' }))
    await inherited.read('https://app.sub.example.eth')
    expect(inherited.noted).toEqual(['[integrations] publisher of a .eth name: read from ENSv2, the entry of an ancestor 2 labels up'])
    const parent = reader(proven({ registry: 'v2', entry: 'example.eth' }))
    await parent.read('https://app.example.eth')
    expect(parent.noted).toEqual(['[integrations] publisher of a .eth name: read from ENSv2, the entry of an ancestor 1 label up'])
    expect([own, inherited, parent].flatMap((one) => one.noted).join(' ')).not.toMatch(/bisq|example|0x|k51/)
  })

  it('notes nothing for a read that did not come to an owner, or for an address that is not a .eth name', async () => {
    const failed = reader({ ok: false, failure: 'not-found', reason: 'no owner' })
    await failed.read('https://bisq.eth')
    const fixed = reader(proven())
    await fixed.read(`https://${CID}.ipfs.orivon`)
    expect([...failed.noted, ...fixed.noted]).toEqual([])
  })

  it('is fixed for an address that is its own content, and asks nobody', async () => {
    const { read, nameOwner } = reader(proven())
    expect(await read(`https://${CID}.ipfs.orivon`)).toEqual({ ok: true, publisher: { kind: 'fixed' } })
    expect(await read(`https://${KEY}.ipns.orivon`)).toEqual({ ok: true, publisher: { kind: 'fixed' } })
    expect(nameOwner).not.toHaveBeenCalled()
  })

  it('cannot be observed for any other address, and asks nobody', async () => {
    const { read, nameOwner } = reader(proven())
    expect(await read('https://example.com')).toEqual({ ok: true, publisher: { kind: 'unobservable' } })
    expect(await read('http://127.0.0.1:8080')).toEqual({ ok: true, publisher: { kind: 'unobservable' } })
    expect(nameOwner).not.toHaveBeenCalled()
  })

  it('is the key the DNSLink of a DNS name served under ipns names, as DNS says it, with no block', async () => {
    const { read, dnslinkValues, nameOwner } = reader(proven(), { ok: true, values: [`/ipfs/${CID}`, `/ipns/${KEY}`, `/ipns/${OTHER}`] })
    expect(await read('https://example-com.ipns.orivon')).toEqual({ ok: true, publisher: { kind: 'dnslink', key: KEY } })
    expect(dnslinkValues).toHaveBeenCalledWith('https://example-com.ipns.orivon', 'example.com', expect.any(Number), undefined)
    expect(nameOwner).not.toHaveBeenCalled()
  })

  it('cannot be observed for a DNSLink that names content and no key, and nothing else is compared', async () => {
    expect(await reader(proven(), { ok: true, values: [`/ipfs/${CID}`] }).read('https://example-com.ipns.orivon')).toEqual({ ok: true, publisher: { kind: 'unobservable' } })
    expect(await reader(proven(), { ok: true, values: ['/ipns/other.example.org'] }).read('https://example-com.ipns.orivon')).toEqual({ ok: true, publisher: { kind: 'unobservable' } })
  })

  it('is no answer when DNS fails, publishes nothing or the read cannot be made', async () => {
    expect(await reader(proven(), { ok: false, failure: 'unavailable', reason: 'no resolver answered' }).read('https://example-com.ipns.orivon')).toEqual({ ok: false, reason: 'no resolver answered' })
    expect(await reader(proven(), { ok: false, failure: 'not-found', reason: 'example.com publishes no DNSLink' }).read('https://example-com.ipns.orivon')).toMatchObject({ ok: false })
    expect(await reader(proven(), new Error('the verifier is not running')).read('https://example-com.ipns.orivon')).toEqual({ ok: false, reason: 'the verifier is not running' })
  })

  it('does not look at DNS for an ipns:// key, an https address or a .eth name', async () => {
    const { read, dnslinkValues } = reader(proven())
    expect(await read(`https://${KEY}.ipns.orivon`)).toEqual({ ok: true, publisher: { kind: 'fixed' } })
    expect(await read('https://example.com')).toEqual({ ok: true, publisher: { kind: 'unobservable' } })
    await read('https://bisq.eth')
    expect(dnslinkValues).not.toHaveBeenCalled()
  })

  it('cannot observe a DNS name in a build that has no way to read DNS', async () => {
    const read = createPublisherReader({ nameOwner: async () => proven() })
    expect(await read('https://example-com.ipns.orivon')).toEqual({ ok: true, publisher: { kind: 'unobservable' } })
  })

  it('does not take a key longer than a record holds for a key, so a forged answer cannot spoil a record', async () => {
    const long = `k51${'q'.repeat(469)}`
    expect(long).toHaveLength(472)
    const result = await reader(proven(), { ok: true, values: [`/ipns/${long}`] }).read('https://example-com.ipns.orivon')
    expect(result).toEqual({ ok: true, publisher: { kind: 'unobservable' } })
    expect(result.ok && isPublisher(result.publisher)).toBe(true)
  })

  it('is its own content for an ipfs origin and asks nobody', async () => {
    const { read, dnslinkValues } = reader(proven())
    expect(await read(`https://${CID}.ipfs.orivon`)).toEqual({ ok: true, publisher: { kind: 'fixed' } })
    expect(dnslinkValues).not.toHaveBeenCalled()
  })

  it('is no answer for text that is not an address', async () => {
    expect(await reader(proven()).read('not an address')).toMatchObject({ ok: false })
  })
})
