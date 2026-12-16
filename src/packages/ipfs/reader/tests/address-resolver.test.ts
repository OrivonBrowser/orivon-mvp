import { afterEach, describe, expect, it, vi } from 'vitest'
import { CID } from 'multiformats/cid'
import { base36 } from 'multiformats/bases/base36'
import { ResolutionError } from '../../../../protocols/resolution/records.js'
import { createIpfsAddressResolvers } from './ipfs-protocol.test-helpers.js'
import { DDOC_TXT_GRACE_MS } from '../../../../protocols/resolution/dnslink.js'
import type { ResolveTxt } from '../../../../protocols/resolution/dnslink.js'
import { dnslinkName, ipfsContent, ipnsKey } from '../../../../protocols/resolution/tests/content-pointers.test-helpers.js'

const V1 = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const V0 = CID.parse(V1).toV0().toString()
const KEY = 'k51qzi5uqu5dipklqpo2uq7advlajxx5wxob0mwyqbxb5zu4htblc4bjipy834'
const NO_DNS: ResolveTxt = async () => { throw new Error('this test looks nothing up') }
const [ipfs, ipns] = createIpfsAddressResolvers({ resolveTxt: NO_DNS })
if (ipfs === undefined || ipns === undefined) throw new Error('two resolvers expected')

describe('the ipfs:// resolver', () => {
  it('answers only ipfs:, and spells every CID as its base32 CIDv1', () => {
    expect(ipfs.namespaces).toEqual(['ipfs:'])
    expect(ipfs.canonicalName?.(V0)).toBe(V1)
    expect(ipfs.canonicalName?.(CID.parse(V1).toString(base36))).toBe(V1)
  })

  it('resolves a canonical CID to itself, proven by the address, with nothing looked up', async () => {
    expect(await ipfs.resolve(V1)).toEqual([{ type: 'contenthash', pointer: ipfsContent(V1), provenance: { via: 'address' } }])
  })

  it('refuses a second spelling, and anything that is not a CID', async () => {
    await expect(ipfs.resolve(CID.parse(V1).toString(base36))).rejects.toMatchObject({ failure: 'invalid-name' })
    await expect(ipfs.resolve('docs.ipfs.tech')).rejects.toMatchObject({ failure: 'invalid-name' })
    expect(() => ipfs.canonicalName?.('nope')).toThrow(ResolutionError)
    expect(() => ipfs.canonicalName?.(`${V1}/sub`)).toThrow(ResolutionError)
  })
})

describe('the ipns:// resolver', () => {
  it('answers only ipns:, spelling a key in base36 and a DNSLink name lowercased', () => {
    expect(ipns.namespaces).toEqual(['ipns:'])
    expect(ipns.canonicalName?.(KEY)).toBe(KEY)
    expect(ipns.canonicalName?.('Docs.IPFS.tech')).toBe('docs.ipfs.tech')
  })

  it('resolves a key to a signed IPNS record to follow, with nothing looked up', async () => {
    expect(await ipns.resolve(KEY)).toEqual([{ type: 'contenthash', pointer: ipnsKey(KEY), provenance: { via: 'address' } }])
  })

  it('refuses a name that is neither', async () => {
    await expect(ipns.resolve('localhost')).rejects.toMatchObject({ failure: 'invalid-name' })
  })
})

describe('the ipns:// resolver, for a DNS name', () => {
  // A sorts before B.
  const A = '/ipfs/bafybeiczsscdsbs7ffqz55asqdf3smv6klcw3gofszvwlyarci47bgf354'
  const B = `/ipfs/${V1}`
  const ARW = `/arw/${'a'.repeat(43)}`
  const MAGNET = `/magnet/urn:btih:${'0a'.repeat(20)}`
  const HASH = 'cd'.repeat(32)

  type Answer = string[][] | Error | 'late' | 'hang'
  /** A TXT resolver over a table by name, logging each question with the signal it came with. */
  function dns (answers: Record<string, Answer>): { resolveTxt: ResolveTxt, asked: string[], signals: Record<string, AbortSignal>, release: () => void } {
    const asked: string[] = []
    const signals: Record<string, AbortSignal> = {}
    let release = (): void => {}
    const resolveTxt: ResolveTxt = async (name, signal) => {
      asked.push(name)
      signals[name] = signal
      const answer = answers[name] ?? []
      if (answer instanceof Error) throw answer
      if (answer === 'hang') return await new Promise((_resolve, reject) => { signal.addEventListener('abort', () => { reject(new Error('stopped')) }) })
      if (answer === 'late') return await new Promise((resolve) => { release = () => { resolve([[`DDOC=0/${HASH}`]]) } })
      return answer
    }
    return { resolveTxt, asked, signals, release: () => { release() } }
  }
  const resolverOver = (rig: { resolveTxt: ResolveTxt }): NonNullable<(typeof ipns)['resolve']> => {
    const [, over] = createIpfsAddressResolvers({ resolveTxt: rig.resolveTxt })
    return over!.resolve
  }
  const link = (value: string, type: string): unknown => ({ type, key: 'dnslink', pointer: dnslinkName('docs.example', value), provenance: { via: 'address' } })

  afterEach(() => { vi.useRealTimers() })

  it('gives one value one contenthash record, the Site Owner Default, that carries its value', async () => {
    const rig = dns({ '_dnslink.docs.example': [[`dnslink=${A}`]] })
    expect(await resolverOver(rig)('docs.example', new AbortController().signal)).toEqual([link(A, 'contenthash')])
  })

  it('gives the first IPFS value the Site Owner Default and every other an ipfs record, in the values sort order', async () => {
    const rig = dns({ '_dnslink.docs.example': [[`dnslink=${B}`], [`dnslink=${A}`], ['dnslink=/ipns/z.example']] })
    expect(await resolverOver(rig)('docs.example', new AbortController().signal)).toEqual([link(A, 'contenthash'), link(B, 'ipfs'), link('/ipns/z.example', 'ipfs')])
  })

  it('types an Arweave and a torrent value as such, and the first IPFS value is still the default', async () => {
    const rig = dns({ '_dnslink.docs.example': [[`dnslink=${ARW}`], [`dnslink=${MAGNET}`], [`dnslink=${A}`]] })
    expect(await resolverOver(rig)('docs.example', new AbortController().signal)).toEqual([link(ARW, 'arw'), link(A, 'contenthash'), link(MAGNET, 'magnet')])
  })

  it('ignores a value of no known namespace, and an id that does not parse', async () => {
    const rig = dns({ '_dnslink.docs.example': [['dnslink=/bzz/abc'], ['dnslink=/arw/short'], ['dnslink=/magnet/nonsense'], ['dnslink=garbage'], [`dnslink=${A}`]] })
    expect(await resolverOver(rig)('docs.example', new AbortController().signal)).toEqual([link(A, 'contenthash')])
  })

  it('gives not-found when no value is usable, also when the domain has a DDOC record', async () => {
    const rig = dns({ '_dnslink.docs.example': [['dnslink=/bzz/abc'], ['v=spf1']], 'docs.example': [[`DDOC=0/${HASH}`]] })
    await expect(resolverOver(rig)('docs.example', new AbortController().signal)).rejects.toMatchObject({ failure: 'not-found', message: 'docs.example publishes no DNSLink' })
  })

  it('gives unavailable when DNS fails', async () => {
    const rig = dns({ '_dnslink.docs.example': new Error('SERVFAIL') })
    await expect(resolverOver(rig)('docs.example', new AbortController().signal)).rejects.toMatchObject({ failure: 'unavailable' })
  })

  it('adds a ddoc record after the values for a DDOC= record on the domain itself', async () => {
    const rig = dns({ '_dnslink.docs.example': [[`dnslink=${A}`]], 'docs.example': [['v=spf1'], [`DDOC=0/${HASH.toUpperCase()}`]] })
    expect(await resolverOver(rig)('docs.example', new AbortController().signal)).toEqual([
      link(A, 'contenthash'),
      { type: 'ddoc', key: 'ddoc-txt', pointer: { kind: 'ddoc-root', bundleHash: `sha256:${HASH}` }, provenance: { via: 'dns', domain: 'docs.example' } }
    ])
    expect(rig.asked.toSorted()).toEqual(['_dnslink.docs.example', 'docs.example'])
  })

  it('keeps the highest of several DDOC versions', async () => {
    const other = 'ef'.repeat(32)
    const rig = dns({ '_dnslink.docs.example': [[`dnslink=${A}`]], 'docs.example': [[`DDOC=0/${HASH}`], [`DDOC=3/${other}`], ['DDOC=x/zz']] })
    const records = await resolverOver(rig)('docs.example', new AbortController().signal) as Array<{ type: string, pointer: unknown }>
    expect(records.filter((record) => record.type === 'ddoc').map((record) => record.pointer)).toEqual([{ kind: 'ddoc-root', bundleHash: `sha256:${other}` }])
  })

  it.each([
    ['a failed apex lookup, or one that answers a DNS error status (the resolver throws)', new Error('SERVFAIL')],
    ['an apex with no DDOC record', [['v=spf1'], [`dnslink=${A}`]]]
  ] as Array<[string, Answer]>)('gives the values alone for %s', async (_what, apex) => {
    const rig = dns({ '_dnslink.docs.example': [[`dnslink=${A}`], [`dnslink=${B}`]], 'docs.example': apex })
    expect(await resolverOver(rig)('docs.example', new AbortController().signal)).toEqual([link(A, 'contenthash'), link(B, 'ipfs')])
  })

  it('goes on without a DDOC answer later than the grace, and cancels that lookup', async () => {
    vi.useFakeTimers()
    const rig = dns({ '_dnslink.docs.example': [[`dnslink=${A}`]], 'docs.example': 'late' })
    const pending = resolverOver(rig)('docs.example', new AbortController().signal)
    await vi.advanceTimersByTimeAsync(DDOC_TXT_GRACE_MS - 1)
    let settled = false
    void pending.then(() => { settled = true })
    await vi.advanceTimersByTimeAsync(0)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(await pending).toEqual([link(A, 'contenthash')])
    expect(rig.signals['docs.example']?.aborted).toBe(true)
    rig.release()
  })

  it('does not wait for the grace when the apex answers at once', async () => {
    vi.useFakeTimers()
    const rig = dns({ '_dnslink.docs.example': [[`dnslink=${A}`]], 'docs.example': [] })
    expect(await resolverOver(rig)('docs.example', new AbortController().signal)).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('starts both lookups together, and stops both when the caller stops waiting', async () => {
    const caller = new AbortController()
    const rig = dns({ '_dnslink.docs.example': 'hang', 'docs.example': 'hang' })
    const pending = resolverOver(rig)('docs.example', caller.signal)
    expect(rig.asked.toSorted()).toEqual(['_dnslink.docs.example', 'docs.example'])
    caller.abort()
    await expect(pending).rejects.toMatchObject({ failure: 'unavailable' })
    expect(Object.values(rig.signals).map((signal) => signal.aborted)).toEqual([true, true])
  })

  it('looks nothing up for an IPNS key or an ipfs:// address', async () => {
    const rig = dns({})
    const [ipfsOver, ipnsOver] = createIpfsAddressResolvers({ resolveTxt: rig.resolveTxt })
    await ipnsOver!.resolve(KEY, new AbortController().signal)
    await ipfsOver!.resolve(V1, new AbortController().signal)
    expect(rig.asked).toEqual([])
  })

  it('goes by the kind of address on the loading screen', () => {
    expect([ipfs?.title, ipns?.title]).toEqual(['IPFS', 'IPNS'])
  })
})
