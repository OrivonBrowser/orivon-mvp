import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { ipfsClaims } from '../../../packages/ipfs/integration/tests/host-world.test-helpers.js'
import { ADDRESSES } from '../../../protocols/address.js'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import { isPublisher } from '../../../integrations/publisher.js'
import { createPublisherReader } from '../publisher-reader.js'
import type { NameProvenance, PublisherNames } from '../publisher-reader.js'

const OWNER = `0x${'ab'.repeat(20)}`
const BASE58 = 'DRpbCBMxVnDK7maPM5tGv6MvB3v1sRMC86PZ8okm21hy'
const BLOCK = 20_000_000
const KEY = 'k51qzi5uqu5dipklqpo2uq7advlajxx5wxob0mwyqbxb5zu4htblc4bjipy834'
const OTHER = 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const SWARM_CID = 'bah5acgza2hpjtffu2a47mvendeplez4go2pvqcajevvunbppgfuakjs6ufra'
const SWARM_CLAIM = { scheme: 'bzz', followsNames: true, identity: 'bzz', by: { row: 'pswarm', name: 'Swarm' } } as const
const ETH_CLAIM = { scheme: 'eth', followsNames: false, identity: 'ethfs', by: { row: 'peth', name: 'Ethereum files' } } as const

const provenAt = (block: number | null = BLOCK): NameProvenance => ({ by: 'A resolver', proven: true, ...(block === null ? {} : { block }) })
const unproven: NameProvenance = { by: 'a public node', proven: false }

type Owner = Awaited<ReturnType<PublisherNames['owner']>>
type Records = Awaited<ReturnType<PublisherNames['records']>>

const owned = (over: Partial<Owner> = {}): Owner => ({ owner: OWNER, provenance: provenAt(), ...over })
const recorded = (ownerDefault: Records['ownerDefault'], provenance: NameProvenance = provenAt()): Records => ({ ownerDefault, provenance })
const ipnsRecord = (key: string): Records['ownerDefault'] => ({ type: 'ipns', value: `ipns://${key}` })

const reader = (owner: Owner | Error = owned(), records: Records | Error = recorded(null), dns: HostReplies['dnslink-values'] | Error = { ok: true, values: [] }, namespaces: readonly string[] = ['.eth']) => {
  const names = {
    answersOwner: vi.fn((namespace: string) => namespaces.includes(namespace)),
    owner: vi.fn(async (): Promise<Owner> => { if (owner instanceof Error) throw owner; return owner }),
    records: vi.fn(async (): Promise<Records> => { if (records instanceof Error) throw records; return records })
  }
  const dnslinkValues = vi.fn(async () => { if (dns instanceof Error) throw dns; return dns })
  const noted: string[] = []
  return { read: createPublisherReader({ names, dnslinkValues, note: (line) => noted.push(line) }), names, dnslinkValues, noted }
}

describe('who publishes a site, as far as this build can tell', () => {
  // The address table serves `ipfs` and `ipns` while the IPFS package's reader claims them, which is how the browser learns them.
  beforeAll(() => { ADDRESSES.claimSchemes(ipfsClaims()) })
  afterAll(() => { ADDRESSES.claimSchemes([]) })

  it('is the account the first resolver of the name says controls it and the key its default record names, both proven', async () => {
    const { read, names } = reader(owned(), recorded(ipnsRecord(KEY)))
    expect(await read('https://bisq.eth')).toEqual({ ok: true, publisher: { kind: 'owner', owner: OWNER, key: KEY }, block: BLOCK })
    expect(names.answersOwner).toHaveBeenCalledWith('.eth')
    expect(names.owner).toHaveBeenCalledWith('https://bisq.eth', 'bisq.eth', expect.any(Number), undefined)
    expect(names.records).toHaveBeenCalledWith('https://bisq.eth', 'bisq.eth', expect.any(Number), undefined)
  })

  it('reads who holds each name above a subname too, from the second level up', async () => {
    const { read, names } = reader(owned(), recorded(null))
    expect(await read('https://app.shop.bisq.eth')).toMatchObject({ ok: true, publisher: { kind: 'owner', owner: OWNER, above: [OWNER, OWNER] } })
    expect(names.owner.mock.calls.map((call) => (call as unknown[])[1])).toEqual(['app.shop.bisq.eth', 'bisq.eth', 'shop.bisq.eth'])
  })

  it('takes no publisher when a name above was not proven', async () => {
    const { read, names } = reader()
    names.owner.mockResolvedValueOnce(owned()).mockResolvedValueOnce(owned({ provenance: unproven }))
    expect(await read('https://app.bisq.eth')).toMatchObject({ ok: false, reason: expect.stringContaining('not proven') })
  })

  it('reads a name of any namespace a resolver answers the owner of, with no branch on which', async () => {
    const { read, names } = reader(owned({ owner: 'abc123' }), recorded(ipnsRecord(KEY)), undefined, ['.sol'])
    expect(await read('https://shop.sol')).toEqual({ ok: true, publisher: { kind: 'owner', owner: 'abc123', key: KEY }, block: BLOCK })
    expect(names.answersOwner).toHaveBeenCalledWith('.sol')
  })

  it('leaves the key out when the default record names none, or names content or a DNS name', async () => {
    for (const ownerDefault of [null, { type: 'ipfs', value: `ipfs://${CID}` }, { type: 'ipns', value: 'ipns://example.com' }, { type: 'ipns', value: 'not an address' }]) {
      const result = await reader(owned(), recorded(ownerDefault)).read('https://bisq.eth')
      expect(result, JSON.stringify(ownerDefault)).toMatchObject({ ok: true, publisher: { kind: 'owner', owner: OWNER } })
      expect((result as { publisher: object }).publisher).not.toHaveProperty('key')
    }
  })

  it('compares an account as text: it is written in lower case', async () => {
    const result = await reader(owned({ owner: OWNER.toUpperCase().replace('0X', '0x') })).read('https://bisq.eth')
    expect(result).toMatchObject({ ok: true, publisher: { owner: OWNER } })
  })

  it('is the earlier of the two blocks, or the one a resolver gave', async () => {
    expect(await reader(owned({ provenance: provenAt(120) }), recorded(null, provenAt(100))).read('https://bisq.eth')).toMatchObject({ ok: true, block: 100 })
    expect(await reader(owned({ provenance: provenAt(null) }), recorded(null, provenAt(100))).read('https://bisq.eth')).toMatchObject({ ok: true, block: 100 })
    expect(await reader(owned({ provenance: provenAt(null) }), recorded(null, provenAt(null))).read('https://bisq.eth')).not.toHaveProperty('block')
  })

  it('is no answer when the owner was not proven, whatever it said, and asks for no records', async () => {
    const { read, names } = reader(owned({ provenance: unproven }), recorded(ipnsRecord(KEY)))
    expect(await read('https://bisq.eth')).toMatchObject({ ok: false, reason: expect.stringContaining('not proven') })
    expect(names.records).not.toHaveBeenCalled()
  })

  it('is no answer when the records were not proven, even with a proven owner', async () => {
    const result = await reader(owned(), recorded(ipnsRecord(KEY), unproven)).read('https://bisq.eth')
    expect(result).toMatchObject({ ok: false, reason: expect.stringContaining('not proven') })
  })

  it('is no answer for a name that has no owner', async () => {
    expect(await reader(owned({ owner: null })).read('https://bisq.eth')).toMatchObject({ ok: false, reason: expect.stringContaining('no owner') })
  })

  it('takes a mixed-case base58 account as its resolver wrote it, since its case is part of it', async () => {
    const { read } = reader(owned({ owner: BASE58 }), recorded(null), undefined, ['.sol'])
    expect(await read('https://shop.sol')).toMatchObject({ ok: true, publisher: { kind: 'owner', owner: BASE58 } })
  })

  it('is no answer for an owner no record can hold, so nothing unreadable is recorded', async () => {
    for (const owner of ['a'.repeat(91), '']) {
      const result = await reader(owned({ owner })).read('https://bisq.eth')
      expect(result, owner.length.toString()).toMatchObject({ ok: false, reason: expect.stringContaining('cannot be recorded') })
    }
  })

  it('notes which resolver answered the owner and which the records, and whether each proved its answer, in words that name no site, account or key', async () => {
    const owner = owned({ provenance: { by: 'Resolver One', proven: true, block: BLOCK } })
    const own = reader(owner, recorded(ipnsRecord(KEY), { by: 'Resolver Two', proven: true, block: BLOCK }))
    await own.read('https://bisq.eth')
    expect(own.noted).toEqual(['[integrations] publisher read of a name: owner answered by Resolver One (proven), records answered by Resolver Two (proven)'])
    expect(own.noted.join(' ')).not.toMatch(/bisq|0x|k51/)
  })

  it('notes a read that came to no publisher with the resolvers that answered and why it ended, and asks no records of an owner it did not take', async () => {
    const refused = reader(owned({ provenance: unproven }), recorded(null))
    await refused.read('https://bisq.eth')
    expect(refused.noted).toEqual(['[integrations] publisher read of a name: owner answered by a public node (not proven); no publisher taken, the owner was not proven'])
    const empty = reader(owned({ owner: null }), recorded(null))
    await empty.read('https://bisq.eth')
    expect(empty.noted).toEqual(['[integrations] publisher read of a name: owner answered by A resolver (proven); no publisher taken, the name has no owner'])
    const records = reader(owned(), recorded(null, { by: 'a second node', proven: false }))
    await records.read('https://bisq.eth')
    expect(records.noted).toEqual(['[integrations] publisher read of a name: owner answered by A resolver (proven), records answered by a second node (not proven); no publisher taken, the records were not proven'])
    const unrecordable = reader(owned({ owner: '' }), recorded(null))
    await unrecordable.read('https://bisq.eth')
    expect(unrecordable.noted).toEqual(['[integrations] publisher read of a name: owner answered by A resolver (proven), records answered by A resolver (proven); no publisher taken, the owner cannot be recorded'])
    expect([refused, empty, records, unrecordable].flatMap((one) => one.noted).join(' ')).not.toMatch(/bisq|0x|k51/)
  })

  it('notes a read that failed before any resolver answered, and keeps a resolver\'s own word on one line', async () => {
    const failed = reader(new Error('the first resolver cannot answer'))
    await failed.read('https://bisq.eth')
    expect(failed.noted).toEqual(['[integrations] publisher read of a name: no resolver answered; no publisher taken, a read failed'])
    const odd = reader(owned({ provenance: { by: 'one\nline\u202e', proven: true } }), recorded(null))
    await odd.read('https://bisq.eth')
    expect(odd.noted).toHaveLength(1)
    expect(odd.noted[0]).not.toMatch(/[\n\u202e]/)
  })

  it('notes nothing for an address that is not a name a resolver answers the owner of', async () => {
    const fixed = reader()
    await fixed.read(`https://${CID}.ipfs.orivon`)
    await fixed.read('https://example.com')
    const dns = reader(owned(), recorded(null), { ok: true, values: [`/ipns/${KEY}`] })
    await dns.read('https://example-com.ipns.orivon')
    expect([...fixed.noted, ...dns.noted]).toEqual([])
  })

  it('is no answer when a resolver failed', async () => {
    expect(await reader(new Error('the first resolver cannot answer')).read('https://bisq.eth')).toEqual({ ok: false, reason: 'the first resolver cannot answer' })
    expect(await reader(owned(), new Error('no node answered')).read('https://bisq.eth')).toEqual({ ok: false, reason: 'no node answered' })
  })

  it('is no observable publisher for a name no resolver answers the owner of, and asks nobody', async () => {
    const { read, names } = reader()
    expect(await read('https://example.com')).toEqual({ ok: true, publisher: { kind: 'unobservable' } })
    expect(await read('http://127.0.0.1:8080')).toEqual({ ok: true, publisher: { kind: 'unobservable' } })
    expect(names.owner).not.toHaveBeenCalled()
    expect(names.records).not.toHaveBeenCalled()
  })

  it('is fixed for an address that is its own content, and asks nobody', async () => {
    const { read, names } = reader()
    expect(await read(`https://${CID}.ipfs.orivon`)).toEqual({ ok: true, publisher: { kind: 'fixed' } })
    expect(await read(`https://${KEY}.ipns.orivon`)).toEqual({ ok: true, publisher: { kind: 'fixed' } })
    expect(names.owner).not.toHaveBeenCalled()
  })

  it('is the key the DNSLink of a DNS name served under ipns names, as DNS says it, with no block', async () => {
    const { read, dnslinkValues, names } = reader(owned(), recorded(null), { ok: true, values: [`/ipfs/${CID}`, `/ipns/${KEY}`, `/ipns/${OTHER}`] })
    expect(await read('https://example-com.ipns.orivon')).toEqual({ ok: true, publisher: { kind: 'dnslink', key: KEY } })
    expect(dnslinkValues).toHaveBeenCalledWith('https://example-com.ipns.orivon', 'example.com', expect.any(Number), undefined)
    expect(names.owner).not.toHaveBeenCalled()
  })

  it('cannot be observed for a DNSLink that names content and no key, and nothing else is compared', async () => {
    expect(await reader(owned(), recorded(null), { ok: true, values: [`/ipfs/${CID}`] }).read('https://example-com.ipns.orivon')).toEqual({ ok: true, publisher: { kind: 'unobservable' } })
    expect(await reader(owned(), recorded(null), { ok: true, values: ['/ipns/other.example.org'] }).read('https://example-com.ipns.orivon')).toEqual({ ok: true, publisher: { kind: 'unobservable' } })
  })

  it('reads the key of a DNSLink value with a slash after it or spaces around it, and a key only from a value of its record type\'s DNSLink namespace', async () => {
    const dns = (...values: string[]) => reader(owned(), recorded(null), { ok: true, values })
    expect(await dns(`/ipns/${KEY}/`).read('https://example-com.ipns.orivon')).toEqual({ ok: true, publisher: { kind: 'dnslink', key: KEY } })
    expect(await dns(` /ipns/${KEY} `).read('https://example-com.ipns.orivon')).toEqual({ ok: true, publisher: { kind: 'dnslink', key: KEY } })
    for (const value of [`ipns://${KEY}`, `/ipns/${KEY}//`, `/ipns/${KEY}/index.html`, `/ipfs/${KEY}`, `/ipns/${CID}`, `/IPNS/${KEY}`, KEY]) {
      expect(await dns(value).read('https://example-com.ipns.orivon'), value).toEqual({ ok: true, publisher: { kind: 'unobservable' } })
    }
  })

  it('reads the key of a default record with a slash after it, and none from a default that is not of the IPNS protocol or has a space before it', async () => {
    const result = (ownerDefault: Records['ownerDefault']) => reader(owned(), recorded(ownerDefault)).read('https://bisq.eth')
    expect(await result({ type: 'ipns', value: `ipns://${KEY}/` })).toMatchObject({ publisher: { key: KEY } })
    for (const ownerDefault of [{ type: 'ipfs', value: `ipns://${KEY}` }, { type: 'ipns', value: `/ipns/${KEY}` }, { type: 'ipns', value: `ipns://${KEY}/a` }, { type: 'ipns', value: ` ipns://${KEY}` }, { type: 'ipns', value: `ipns://${KEY}//` }, { type: 'web3', value: `ipns://${KEY}` }]) {
      expect((await result(ownerDefault) as { publisher: object }).publisher, JSON.stringify(ownerDefault)).not.toHaveProperty('key')
    }
  })

  it('is no answer when DNS fails, publishes nothing or the read cannot be made', async () => {
    expect(await reader(owned(), recorded(null), { ok: false, failure: 'unavailable', reason: 'no resolver answered' }).read('https://example-com.ipns.orivon')).toEqual({ ok: false, reason: 'no resolver answered' })
    expect(await reader(owned(), recorded(null), { ok: false, failure: 'not-found', reason: 'example.com publishes no DNSLink' }).read('https://example-com.ipns.orivon')).toMatchObject({ ok: false })
    expect(await reader(owned(), recorded(null), new Error('the verifier is not running')).read('https://example-com.ipns.orivon')).toEqual({ ok: false, reason: 'the verifier is not running' })
  })

  it('does not look at DNS for an ipns:// key, an https address or a .eth name', async () => {
    const { read, dnslinkValues } = reader()
    expect(await read(`https://${KEY}.ipns.orivon`)).toEqual({ ok: true, publisher: { kind: 'fixed' } })
    expect(await read('https://example.com')).toEqual({ ok: true, publisher: { kind: 'unobservable' } })
    await read('https://bisq.eth')
    expect(dnslinkValues).not.toHaveBeenCalled()
  })

  it('cannot observe a DNS name in a build that has no way to read DNS', async () => {
    const { names } = reader()
    const read = createPublisherReader({ names })
    expect(await read('https://example-com.ipns.orivon')).toEqual({ ok: true, publisher: { kind: 'unobservable' } })
  })

  it('does not take a key longer than a record holds for a key, so a forged answer cannot spoil a record', async () => {
    const long = `k51${'q'.repeat(469)}`
    expect(long).toHaveLength(472)
    const result = await reader(owned(), recorded(null), { ok: true, values: [`/ipns/${long}`] }).read('https://example-com.ipns.orivon')
    expect(result).toEqual({ ok: true, publisher: { kind: 'unobservable' } })
    expect(result.ok && isPublisher(result.publisher)).toBe(true)
  })

  it('is its own content for an ipfs origin and asks nobody', async () => {
    const { read, dnslinkValues } = reader()
    expect(await read(`https://${CID}.ipfs.orivon`)).toEqual({ ok: true, publisher: { kind: 'fixed' } })
    expect(dnslinkValues).not.toHaveBeenCalled()
  })

  it('is no answer for text that is not an address', async () => {
    expect(await reader().read('not an address')).toMatchObject({ ok: false })
  })
})

// The read is made from what the claim of the origin's scheme says, with no scheme named: the same answers the IPFS package's schemes always had, for the Swarm and Ethereum claims as well.
describe('who publishes a site served under a scheme an integration claims', () => {
  afterEach(() => { ADDRESSES.claimSchemes([]) })
  const claimed = (...claims: readonly object[]): void => { ADDRESSES.claimSchemes([...ipfsClaims(), ...claims] as never) }

  it('is fixed for a name in the one fixed form of the claim\'s record type, whichever scheme the claim is for, and asks nobody', async () => {
    claimed(SWARM_CLAIM)
    const { read, names, dnslinkValues } = reader()
    expect(await read(`https://${SWARM_CID}.bzz.orivon`)).toEqual({ ok: true, publisher: { kind: 'fixed' } })
    expect(await read(`https://${CID}.ipfs.orivon`)).toEqual({ ok: true, publisher: { kind: 'fixed' } })
    expect(await read(`https://${CID}.ipns.orivon`)).toEqual({ ok: true, publisher: { kind: 'fixed' } })
    expect(names.owner).not.toHaveBeenCalled()
    expect(dnslinkValues).not.toHaveBeenCalled()
  })

  it('is fixed for a key of the claim\'s record type, and is read through DNSLink for a DNS name it reads so', async () => {
    claimed()
    const { read, dnslinkValues } = reader(owned(), recorded(null), { ok: true, values: [`/ipns/${KEY}`] })
    expect(await read(`https://${KEY}.ipns.orivon`)).toEqual({ ok: true, publisher: { kind: 'fixed' } })
    expect(await read(`https://${KEY}.ipfs.orivon`)).toEqual({ ok: true, publisher: { kind: 'fixed' } })
    expect(dnslinkValues).not.toHaveBeenCalled()
    expect(await read('https://example-com.ipns.orivon')).toEqual({ ok: true, publisher: { kind: 'dnslink', key: KEY } })
    expect(dnslinkValues).toHaveBeenCalledWith('https://example-com.ipns.orivon', 'example.com', expect.any(Number), undefined)
  })

  it('is not observable for a name of a claim with no record type, or one whose record type has no fixed form, a third party\'s scheme and eth:// among them', async () => {
    claimed(ETH_CLAIM, { scheme: 'web3', followsNames: false, by: { row: 'pweb3', name: 'web3' } })
    const { read, names, dnslinkValues } = reader()
    expect(await read(`https://0x${'ab'.repeat(20)}.eth.orivon`)).toEqual({ ok: true, publisher: { kind: 'unobservable' } })
    expect(await read(`https://${CID}.web3.orivon`)).toEqual({ ok: true, publisher: { kind: 'unobservable' } })
    expect(await read('https://example-com.web3.orivon')).toEqual({ ok: true, publisher: { kind: 'unobservable' } })
    expect(names.owner).not.toHaveBeenCalled()
    expect(dnslinkValues).not.toHaveBeenCalled()
  })

  it('is fixed for the content id of a third party\'s scheme whose claim names the record type of content ids, as for the IPFS package\'s own', async () => {
    claimed({ scheme: 'mynet', followsNames: false, identity: 'ipfs', by: { row: 'pmynet', name: 'My network' } })
    expect(await reader().read(`https://${CID}.mynet.orivon`)).toEqual({ ok: true, publisher: { kind: 'fixed' } })
  })

  it('is not observable for a name of no claimed scheme at all, and keeps no answer for a scheme that is no longer claimed', async () => {
    ADDRESSES.claimSchemes([])
    const { read, names } = reader()
    expect(await read(`https://${CID}.ipfs.orivon`)).toEqual({ ok: true, publisher: { kind: 'unobservable' } })
    expect(names.owner).not.toHaveBeenCalled()
  })
})
