import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { answeredByVerifierNow, servedByVerifier } from '../verifier-origin.js'
import { ensurePublicUnicastOrigin } from '../install-origin.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'

beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

describe('servedByVerifier', () => {
  it('is true for an https origin a protocol serves only', () => {
    expect(servedByVerifier('https://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi.ipfs.orivon/')).toBe(true)
    expect(servedByVerifier('https://ipfs.orivon/Qm')).toBe(true)
    expect(servedByVerifier('https://orivon')).toBe(false)
    expect(servedByVerifier('https://vitalik.eth')).toBe(true)
    expect(servedByVerifier('https://app.ens.eth/path')).toBe(true)
    expect(servedByVerifier('http://freetube.eth')).toBe(false)
    expect(servedByVerifier('https://eth.example.com')).toBe(false)
    expect(servedByVerifier('https://example.eth.com')).toBe(false)
    expect(servedByVerifier('not a url')).toBe(false)
  })
})

describe('servedByVerifier for a name of a top-level domain a resolver put on the integration path', () => {
  afterEach(() => { NAME_ROUTER.setGroups([]) })

  it('follows the person\'s order for the name\'s own domain, and no front\'s decision: it keys a partition, a session and the grants of an app, which must not move for any other reason', () => {
    expect(servedByVerifier('https://shop.ox/')).toBe(false)
    NAME_ROUTER.setGroups([{ key: '.ox', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }, { key: '.com', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }, { key: '*', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    expect(servedByVerifier('https://shop.ox/')).toBe(true)
    NAME_ROUTER.record('shop.ox', 'address', undefined)
    NAME_ROUTER.record('app.example.com', 'content', undefined)
    expect(servedByVerifier('https://shop.ox/')).toBe(true)
    for (const url of ['https://app.example.com/', 'https://app.example.org/']) expect(servedByVerifier(url), url).toBe(false)
    NAME_ROUTER.setGroups([])
    expect(servedByVerifier('https://shop.ox/')).toBe(false)
  })
})

describe('answeredByVerifierNow for a name of a top-level domain a resolver put on the integration path', () => {
  afterEach(() => { NAME_ROUTER.setGroups([]) })
  const resolverFirst = (): void => { NAME_ROUTER.setGroups([{ key: '.ox', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }]) }

  it('is true while the chain answers content, or nothing is known of the host yet', () => {
    expect(answeredByVerifierNow('https://shop.ox/')).toBe(false)
    resolverFirst()
    expect(answeredByVerifierNow('https://shop.ox/')).toBe(true)
    NAME_ROUTER.record('shop.ox', 'content', undefined)
    expect(answeredByVerifierNow('https://shop.ox/')).toBe(true)
    expect(answeredByVerifierNow('http://shop.ox/')).toBe(false)
  })

  it('is false for a host the chain answered with an address or the engine, which is fetched as any other site and has addresses to check', () => {
    resolverFirst()
    NAME_ROUTER.record('shop.ox', 'address', undefined)
    expect(answeredByVerifierNow('https://shop.ox/')).toBe(false)
    NAME_ROUTER.record('shop.ox', 'engine', undefined)
    expect(answeredByVerifierNow('https://shop.ox/')).toBe(false)
    expect(answeredByVerifierNow('https://other.ox/')).toBe(true)
  })

  it('reads the decision of the host\'s own road, never a tunnel\'s', () => {
    resolverFirst()
    NAME_ROUTER.record('shop.ox', 'address', 'nym')
    expect(answeredByVerifierNow('https://shop.ox/')).toBe(true)
  })
})

describe('ensurePublicUnicastOrigin for a .eth origin', () => {
  it('passes without resolving anything, and hands on no address', async () => {
    let asked = 0
    const result = await ensurePublicUnicastOrigin('https://vitalik.eth', async () => { asked++; return ['127.0.0.1'] })
    expect(result).toEqual({ ok: true, addresses: [] })
    expect(asked).toBe(0)
  })

  it('still refuses a developer name over plain http', async () => {
    expect((await ensurePublicUnicastOrigin('http://freetube.eth', async () => ['127.0.0.1'])).ok).toBe(false)
  })
})

describe('ensurePublicUnicastOrigin while the whole browser is on the tunnel', () => {
  const farEnd = (resolve: (host: string) => Promise<string[]>, atFarEnd: (origin: string) => boolean) => Object.assign(resolve, { atFarEnd })

  it('resolves no name here, since the far end resolves it, and hands on no address', async () => {
    let asked = 0
    const resolver = farEnd(async () => { asked++; return ['127.0.0.1'] }, () => true)
    expect(await ensurePublicUnicastOrigin('https://app.example', resolver)).toEqual({ ok: true, addresses: [] })
    expect(asked).toBe(0)
  })

  it('still refuses a literal that is not public, a plain-http origin and a .localhost name', async () => {
    const resolver = farEnd(async () => [], () => true)
    for (const origin of ['https://127.0.0.1', 'https://10.0.0.8', 'http://app.example', 'https://app.localhost']) expect((await ensurePublicUnicastOrigin(origin, resolver)).ok, origin).toBe(false)
  })

  it('resolves as it always did for an origin the tunnel does not carry', async () => {
    const resolver = farEnd(async () => ['93.184.216.34'], () => false)
    expect(await ensurePublicUnicastOrigin('https://app.example', resolver)).toEqual({ ok: true, addresses: ['93.184.216.34'] })
  })
})
