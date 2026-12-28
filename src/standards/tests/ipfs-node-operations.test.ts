// IPFS_0_3's operations of a site's own IPFS node: the blocks, providers and signed records it reads, the records it puts and keeps, its keys and its addresses.
// What each takes and answers, the group it is in, and the offline vectors that tell an implementation what to refuse.
import { generateKeyPairFromSeed } from '@libp2p/crypto/keys'
import { ipnsValidator } from 'ipns/validator'
import { multihashToIPNSRoutingKey } from 'ipns'
import { base36 } from 'multiformats/bases/base36'
import { CID as ContentId } from 'multiformats/cid'
import { describe, expect, it } from 'vitest'
import { runConformance } from '../conformance.js'
import { createOfficialRegistry, OFFICIAL_MODULES } from '../official/index.js'

const registry = createOfficialRegistry()
const module3 = OFFICIAL_MODULES.find((module) => module.code === 'IPFS_0_3')!
const CID = 'bafybeiczsscdsbs7ffqz55asqdf3smv6klcw3gofszvwlyarci47bgf354'
const NAME = 'k51qzi5uqu5dh9ihj3pzdy9b88njuiyxo2gj0luujl4g1mv4rhtvqsr5hjpyl5'
const call = (fn: string, args: unknown[]): boolean => registry.checkCall('IPFS_0_3', fn, args).ok
const result = (fn: string, value: unknown): boolean => registry.checkResult('IPFS_0_3', fn, value).ok

/** The functions this step added, the group each is in, and what a call of each is allowed to cost. */
const ADDED = {
  block: { group: 'read', deadlineMs: 30_000, effect: 'network' },
  providers: { group: 'read', deadlineMs: 45_000, effect: 'network' },
  nameRecord: { group: 'read', deadlineMs: 60_000, effect: 'network' },
  namePut: { group: 'address', deadlineMs: 60_000, effect: 'network' },
  nameKept: { group: 'address', deadlineMs: 15_000, effect: 'local' },
  nameUnkeep: { group: 'address', deadlineMs: 15_000, effect: 'local' },
  keys: { group: 'address', deadlineMs: 15_000, effect: 'local' },
  peerAddresses: { group: 'publish', deadlineMs: 10_000, effect: 'local' }
} as const

describe('IPFS_0_3 beside the IPFS_0_2 it widens', () => {
  it('holds each new function in the group the standard names, with the deadline and effect it names', () => {
    for (const [name, expected] of Object.entries(ADDED)) {
      const spec = module3.functions[name]
      expect({ group: spec?.group, deadlineMs: spec?.deadlineMs, effect: spec?.effect }, name).toEqual(expected)
    }
  })

  it('keeps the new reads in the read group, and the rest in the publish and address groups, none of which the browser answers alone', () => {
    expect([...registry.functionsFor('IPFS_0_3', ['read'])].sort()).toEqual(['block', 'get', 'nameGet', 'nameRecord', 'providers', 'resolve', 'stat'])
    expect([...registry.functionsFor('IPFS_0_3', ['address'])].sort()).toEqual(['keyCreate', 'keys', 'nameKept', 'namePublish', 'namePut', 'nameUnkeep'])
    expect([...registry.functionsFor('IPFS_0_3', ['publish'])].sort()).toEqual(['peerAddresses', 'provide', 'published', 'unprovide'])
    expect(registry.isCoreAnswered('IPFS_0_3', 'read')).toBe(false)
    expect(registry.isCoreAnswered('IPFS_0_3', 'address')).toBe(false)
    expect(registry.isCoreAnswered('IPFS_0_3', 'publish')).toBe(false)
  })

  it('leaves every risk where IPFS_0_2 has it', () => {
    for (const group of Object.keys(module3.groups)) expect(registry.riskOf('IPFS_0_3', group), group).toBe(registry.riskOf('IPFS_0_2', group))
  })

  it('leaves the new functions out of IPFS_0_1 and IPFS_0_2, whose functions are fixed, and leaves IPFS_0_2 as it was', () => {
    for (const code of ['IPFS_0_1', 'IPFS_0_2']) {
      for (const name of Object.keys(ADDED)) expect(registry.functionsFor(code), `${code} ${name}`).not.toContain(name)
    }
    expect(Object.keys(OFFICIAL_MODULES.find((module) => module.code === 'IPFS_0_2')!.functions).sort()).toEqual([...registry.functionsFor('IPFS_0_2')].sort())
    expect(registry.checkCall('IPFS_0_2', 'block', [CID]).ok).toBe(false)
  })
})

describe('the reads of a node: block, providers and nameRecord', () => {
  it('takes a content id and the one option network for a block, which is at most 2 MiB', () => {
    expect(call('block', [CID])).toBe(true)
    expect(call('block', [CID, {}])).toBe(true)
    expect(call('block', [CID, { network: true }])).toBe(true)
    expect(call('block', [CID, { network: 'yes' }])).toBe(false)
    expect(call('block', [CID, { other: true }])).toBe(false)
    expect(call('block', [])).toBe(false)
    expect(call('block', ['x'.repeat(201)])).toBe(false)
    expect(call('block', [CID, {}, 'more'])).toBe(false)
    expect(result('block', new Uint8Array(2_097_152))).toBe(true)
    expect(result('block', new Uint8Array(2_097_153))).toBe(false)
    expect(result('block', 'text')).toBe(false)
  })

  it('takes timeoutMs from 1000 to 30000 and max from 1 to 64 for the providers of a content id, and no other number', () => {
    expect(call('providers', [CID])).toBe(true)
    expect(call('providers', [CID, { timeoutMs: 1000, max: 1 }])).toBe(true)
    expect(call('providers', [CID, { timeoutMs: 30_000, max: 64 }])).toBe(true)
    for (const options of [{ max: 0 }, { max: 65 }, { max: 1.5 }, { timeoutMs: 999 }, { timeoutMs: 30_001 }, { timeoutMs: '8000' }, { count: 5 }]) expect(call('providers', [CID, options]), JSON.stringify(options)).toBe(false)
    expect(call('providers', [])).toBe(false)
  })

  it('answers the count, whether the lookup was whole and at most 64 peers of at most 100 characters', () => {
    expect(result('providers', { count: 0, complete: true, peers: [] })).toBe(true)
    expect(result('providers', { count: 64, complete: false, peers: Array.from({ length: 64 }, () => 'p'.repeat(100)) })).toBe(true)
    expect(result('providers', { count: 65, complete: false, peers: Array.from({ length: 65 }, () => 'p') })).toBe(false)
    expect(result('providers', { count: 1, complete: false, peers: ['p'.repeat(101)] })).toBe(false)
    expect(result('providers', { count: -1, complete: true, peers: [] })).toBe(false)
    expect(result('providers', { count: 1, peers: ['p'] })).toBe(false)
  })

  it('takes a name and answers a signed record found, none or ended, with the bytes only for the record found', () => {
    expect(call('nameRecord', [NAME])).toBe(true)
    expect(call('nameRecord', [])).toBe(false)
    expect(call('nameRecord', [NAME, 'a'])).toBe(false)
    expect(call('nameRecord', ['x'.repeat(129)])).toBe(false)
    expect(result('nameRecord', { state: 'found', record: new Uint8Array(10_240), value: '/ipfs/bafy', sequence: 3, validUntil: 1_900_000_000_000 })).toBe(true)
    expect(result('nameRecord', { state: 'found', record: new Uint8Array(10_241), value: '/ipfs/bafy' })).toBe(false)
    expect(result('nameRecord', { state: 'none' })).toBe(true)
    expect(result('nameRecord', { state: 'ended', sequence: 3, validUntil: 1_600_000_000_000 })).toBe(true)
    expect(result('nameRecord', { state: 'found', record: new Uint8Array(1), value: '/ipfs/bafy', sequence: 2 ** 53 })).toBe(false)
    expect(result('nameRecord', { state: 'missing' })).toBe(false)
    expect(result('nameRecord', {})).toBe(false)
  })
})

describe('the records a node puts and keeps: namePut, nameKept, nameUnkeep and keys', () => {
  it('takes a name, a signed record of at most 10 KiB and an every of 1 to 24 hours in seconds', () => {
    expect(call('namePut', [NAME, new Uint8Array(10)])).toBe(true)
    expect(call('namePut', [NAME, new Uint8Array(10_240)])).toBe(true)
    expect(call('namePut', [NAME, new Uint8Array(10_241)])).toBe(false)
    expect(call('namePut', [NAME, new Uint8Array(10), {}])).toBe(true)
    for (const every of [3600, 43_200, 86_400]) expect(call('namePut', [NAME, new Uint8Array(10), { every }]), String(every)).toBe(true)
    for (const every of [10, 3599, 86_401, 1.5, '3600', -3600]) expect(call('namePut', [NAME, new Uint8Array(10), { every }]), String(every)).toBe(false)
    expect(call('namePut', [NAME])).toBe(false)
    expect(call('namePut', [NAME, 'record'])).toBe(false)
    expect(call('namePut', ['x'.repeat(129), new Uint8Array(10)])).toBe(false)
    expect(call('namePut', [NAME, new Uint8Array(10), { every: 3600 }, 'more'])).toBe(false)
  })

  it('answers ok or stale with what the put did, never a question the person was asked, since none is', () => {
    expect(result('namePut', { verdict: 'ok', sequence: 4, validUntil: 1_900_000_000_000, checked: 'network', put: 'done', peers: 7 })).toBe(true)
    expect(result('namePut', { verdict: 'ok', sequence: 4, validUntil: 1_900_000_000_000, checked: 'local', put: 'pending' })).toBe(true)
    expect(result('namePut', { verdict: 'stale', highest: 9, checked: 'network' })).toBe(true)
    for (const verdict of ['declined', 'dismissed', 'exclude', 'unscanned', 'ask-agent']) expect(result('namePut', { verdict }), verdict).toBe(false)
    expect(result('namePut', { verdict: 'ok', checked: 'somewhere' })).toBe(false)
    expect(result('namePut', { verdict: 'ok', put: 'maybe' })).toBe(false)
    expect(result('namePut', { verdict: 'ok', peers: -1 })).toBe(false)
    expect(result('namePut', { sequence: 1 })).toBe(false)
  })

  it('lets namePublish say how far its put got, as namePut does, with the peers it had when it answered', () => {
    const made = { verdict: 'ok', name: NAME, sequence: 5, peers: 0 }
    expect(result('namePublish', made)).toBe(true)
    expect(result('namePublish', { ...made, put: 'pending' })).toBe(true)
    expect(result('namePublish', { ...made, peers: 3, put: 'done' })).toBe(true)
    expect(result('namePublish', { ...made, put: 'maybe' })).toBe(false)
    expect(result('namePublish', { ...made, put: 1 })).toBe(false)
  })

  it('lists at most 64 kept names and 64 keys, and takes nothing for either', () => {
    const kept = { name: NAME, value: '/ipfs/bafy', sequence: 3, validUntil: 1_900_000_000_000, every: 43_200 }
    expect(call('nameKept', [])).toBe(true)
    expect(call('nameKept', [NAME])).toBe(false)
    expect(result('nameKept', [])).toBe(true)
    expect(result('nameKept', [kept, { ...kept, published: 1_800_000_000_000, peers: 12 }])).toBe(true)
    expect(result('nameKept', [{ name: NAME, value: '/ipfs/bafy', validUntil: 1_900_000_000_000, every: 43_200 }])).toBe(true)
    expect(result('nameKept', Array.from({ length: 64 }, () => kept))).toBe(true)
    expect(result('nameKept', Array.from({ length: 65 }, () => kept))).toBe(false)
    expect(result('nameKept', [{ ...kept, every: 60 }])).toBe(false)
    expect(result('nameKept', [{ name: NAME }])).toBe(false)
    const key = { label: 'site', name: NAME }
    expect(call('keys', [])).toBe(true)
    expect(call('keys', ['site'])).toBe(false)
    expect(result('keys', [key, { ...key, cid: CID, sequence: 2, published: 1_800_000_000_000 }])).toBe(true)
    expect(result('keys', Array.from({ length: 64 }, () => key))).toBe(true)
    expect(result('keys', Array.from({ length: 65 }, () => key))).toBe(false)
    expect(result('keys', [{ label: 'x'.repeat(65), name: NAME }])).toBe(false)
    expect(result('keys', [{ label: 'site' }])).toBe(false)
  })

  it('takes a name to stop keeping and answers whether this site kept it', () => {
    expect(call('nameUnkeep', [NAME])).toBe(true)
    expect(call('nameUnkeep', [])).toBe(false)
    expect(call('nameUnkeep', [NAME, 'more'])).toBe(false)
    expect(result('nameUnkeep', true)).toBe(true)
    expect(result('nameUnkeep', false)).toBe(true)
    expect(result('nameUnkeep', 'yes')).toBe(false)
  })
})

describe('the addresses of a node: peerAddresses', () => {
  it('takes nothing and answers the peer id and at most 16 addresses of at most 512 characters', () => {
    expect(call('peerAddresses', [])).toBe(true)
    expect(call('peerAddresses', [1])).toBe(false)
    expect(result('peerAddresses', { peer: '12D3KooWabc', addresses: [] })).toBe(true)
    expect(result('peerAddresses', { peer: '12D3KooWabc', addresses: Array.from({ length: 16 }, () => 'a'.repeat(512)) })).toBe(true)
    expect(result('peerAddresses', { peer: '12D3KooWabc', addresses: Array.from({ length: 17 }, () => 'a') })).toBe(false)
    expect(result('peerAddresses', { peer: '12D3KooWabc', addresses: ['a'.repeat(513)] })).toBe(false)
    expect(result('peerAddresses', { addresses: [] })).toBe(false)
  })
})

describe('what the group words and the behaviour tell a person and an implementation', () => {
  it('say what the new functions learn: the records and providers read, the addresses given, the records handed in and the names kept', () => {
    expect(module3.groups['read']?.learns).toMatch(/the signed records of names and who provides a content id/)
    expect(module3.groups['address']?.words).toBe('Keep lasting IPFS addresses for your site, and keep names findable, valid for up to a year')
    expect(module3.groups['address']?.learns).toMatch(/the names it publishes and keeps, the records it hands in/)
    expect(module3.groups['address']?.privacy).toMatch(/puts these records, as often as every hour/)
    // The site is handed the addresses peers reach this computer at (`peerAddresses`), so the line about who may see them names it; what the integration learns is what the older code's says.
    expect(module3.groups['publish']?.privacy).toMatch(/visitors, the network and this site may see this computer's network address, even with a relay you set, which sees every visit/)
    expect(module3.groups['publish']?.learns).toBe(OFFICIAL_MODULES.find((module) => module.code === 'IPFS_0_2')?.groups['publish']?.learns)
  })

  it('say a site keeps up to 512 MiB, and that a folder past one CAR of 32 MiB comes in parts', () => {
    expect(module3.groups['store']?.learns).toMatch(/up to 512 MiB/)
    const text = module3.behaviour.text
    expect(text).toMatch(/at most 512 MiB in its own space/)
    expect(text).toMatch(/one CAR of at most 32 MiB, so a folder larger than that comes in parts/)
    expect(text).toMatch(/may leave out blocks the site already keeps pinned/)
    expect(registry.checkCall('IPFS_0_3', 'importBegin', ['big', 33_554_432]).ok).toBe(true)
    expect(registry.checkCall('IPFS_0_3', 'importBegin', ['big', 33_554_433]).ok).toBe(false)
  })

  it('say each new function in the behaviour text, and that no question comes before a put', () => {
    for (const name of Object.keys(ADDED)) expect(module3.behaviour.text, name).toContain(`${name} `)
    expect(module3.behaviour.text).toMatch(/It asks nothing past the address grant/)
  })

  it('leave the earlier groups\' words as IPFS_0_2 has them where nothing was added, so the rows that merge versions still merge', () => {
    const earlier = OFFICIAL_MODULES.find((module) => module.code === 'IPFS_0_2')!
    for (const group of ['read', 'preview', 'publish']) expect(module3.groups[group]?.words, group).toBe(earlier.groups[group]?.words)
  })

  it('declares no group that runs a kept folder unseen and no function that reads what it showed, in either version', () => {
    for (const code of ['IPFS_0_2', 'IPFS_0_3']) {
      const module = OFFICIAL_MODULES.find((each) => each.code === code)!
      expect(Object.keys(module.groups), code).not.toContain('inspect')
      expect(Object.keys(module.functions).filter((name) => /inspect/i.test(name)), code).toEqual([])
      expect([...registry.functionsFor(code, ['inspect'])], code).toEqual([])
      expect(registry.checkCall(code, 'previewInspect', ['bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi']).ok, code).toBe(false)
      expect(registry.checkCall(code, 'previewInspectFolder', [new Uint8Array(8)]).ok, code).toBe(false)
      expect(module.behaviour.text, code).not.toMatch(/inspect/i)
    }
  })
})

describe('the offline vectors of the new functions', () => {
  const vectors = module3.behaviour.vectors
  const expecting = (fn: string) => vectors.filter((vector) => vector.fn === fn)

  it('have one or more for every new function that has an answer to refuse or to shape, none of them live', () => {
    for (const name of ['block', 'providers', 'nameRecord', 'namePut', 'nameKept', 'nameUnkeep', 'keys']) {
      expect(expecting(name).length, name).toBeGreaterThan(0)
      for (const vector of expecting(name)) expect(vector.live, name).toBeUndefined()
    }
  })

  it('refuse a block that is no content id, providers with max 0, a record of a DNS name and an unkeep of text that is no key, all as invalid', () => {
    expect(expecting('block')).toEqual([{ fn: 'block', args: ['not a content id'], expect: { kind: 'error', code: 'invalid' } }])
    expect(expecting('providers').map((vector) => vector.args[1])).toEqual([undefined, { max: 0 }])
    expect(expecting('nameRecord')).toEqual([{ fn: 'nameRecord', args: ['example.com'], expect: { kind: 'error', code: 'invalid' } }])
    expect(expecting('nameUnkeep')).toEqual([{ fn: 'nameUnkeep', args: ['not a key'], expect: { kind: 'error', code: 'invalid' } }])
    expect(expecting('nameKept')[0]?.expect).toEqual({ kind: 'shape' })
    expect(expecting('keys')[0]?.expect).toEqual({ kind: 'shape' })
  })

  it('refuse a put of a name that is no key, a record that does not decode, a signature that is not the name\'s, a record that ended and an every out of range', () => {
    const puts = expecting('namePut')
    expect(puts).toHaveLength(5)
    for (const vector of puts) expect(vector.expect, JSON.stringify(vector.args.slice(0, 1))).toEqual({ kind: 'error', code: 'invalid' })
    const [noKey, noRecord, signedByOther, ended, everOutOfRange] = puts
    expect(noKey?.args[0]).toBe('not a key')
    expect(noRecord?.args[1]).toBe('0102030405')
    expect(signedByOther?.args[0]).not.toBe(ended?.args[0])
    expect((everOutOfRange?.args[2] as { every?: number }).every).toBe(10)
  })

  it('carry records that are what they say: one valid for the key that signed it, the same one under another key\'s name, and one that has ended', async () => {
    const [noKey, noRecord, signedByOther, ended, everOutOfRange] = expecting('namePut')
    const live = noKey?.args[1] as string
    expect(signedByOther?.args[1]).toBe(live)
    expect(everOutOfRange?.args[1]).toBe(live)
    const key = async (byte: number) => await generateKeyPairFromSeed('Ed25519', new Uint8Array(32).fill(byte))
    const [keyA, keyB] = [await key(0x11), await key(0x22)]
    const nameOf = (made: typeof keyA): string => ContentId.createV1(0x72, made.publicKey.toMultihash()).toString(base36)
    expect(ended?.args[0]).toBe(nameOf(keyA))
    expect(signedByOther?.args[0]).toBe(nameOf(keyB))
    const bytes = (hex: unknown): Uint8Array => Uint8Array.from(Buffer.from(hex as string, 'hex'))
    const routing = (made: typeof keyA): Uint8Array => multihashToIPNSRoutingKey(made.publicKey.toMultihash())
    await expect(ipnsValidator(routing(keyA), bytes(live))).resolves.toBeUndefined()
    await expect(ipnsValidator(routing(keyB), bytes(live))).rejects.toMatchObject({ name: 'SignatureVerificationError' })
    await expect(ipnsValidator(routing(keyA), bytes(ended?.args[1]))).rejects.toMatchObject({ name: 'RecordExpiredError' })
    await expect(ipnsValidator(routing(keyA), bytes(noRecord?.args[1]))).rejects.toThrow()
  })

  it('pass an implementation that refuses every call as invalid, for exactly the vectors of the groups a node provides that expect invalid', async () => {
    const report = await runConformance(module3, async () => { throw Object.assign(new Error('refused'), { code: 'invalid' }) })
    const wanted = vectors.filter((vector) => vector.expect.kind === 'error' && vector.expect.code === 'invalid' && vector.live !== true && module3.groups[module3.functions[vector.fn]?.group ?? '']?.coreAnswered !== true)
    expect(report.passed).toBe(wanted.length)
    expect(report.failed.map((failure) => failure.fn)).not.toContain('block')
  })
})
