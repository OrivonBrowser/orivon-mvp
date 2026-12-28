import { describe, expect, it } from 'vitest'
import { isFakeIpAnswer } from '../address.js'
import { checkConnect, connectStillAuthorised, regrantDecision } from '../connect.js'
import { noResolution, resolverFor } from './connect.test-helpers.js'

// A proxy that runs on this computer in fake-IP mode answers every name with an address in 198.18.0.0/15 and routes by the name it was asked for. A name-bound check of a host instance's net may
// accept such an answer; a literal address, a site's own `connect`, and every other reserved or private range keep being refused. The check takes the allowance as an option no caller gets by default.
const OWN = '198.18.0.1'
const ALLOWED = { fakeIpAnswers: true, ownAddress: (address: string) => address === OWN } as const

describe('isFakeIpAnswer', () => {
  it('is true for the two /16 of 198.18.0.0/15, and for nothing outside them', () => {
    for (const address of ['198.18.0.0', '198.18.0.5', '198.19.255.255', '198.19.0.1']) expect(isFakeIpAnswer(address)).toBe(true)
    for (const address of ['198.17.255.255', '198.20.0.0', '192.168.1.5', '10.0.0.1', '127.0.0.1', '100.64.0.9', '93.184.216.34', '2001:db8::1', 'rpc.example', '']) expect(isFakeIpAnswer(address)).toBe(false)
  })

  it('is false for an IPv6 spelling of one: only the IPv4 range is let through, as an answer a proxy gives', () => {
    expect(isFakeIpAnswer('::ffff:198.18.0.5')).toBe(false)
  })
})

describe('a name that answers an address of the benchmarking range', () => {
  const resolve = resolverFor({ 'rpc.example': ['198.18.0.5'], 'mixed.example': ['93.184.216.34', '198.19.1.1'], 'both.example': ['198.18.0.5', '10.0.0.1'] })

  it('is refused by default, for a wildcard pattern and for a pattern naming the host: the check every other caller has', async () => {
    expect((await checkConnect(['*:443'], 'rpc.example', 443, resolve)).allowed).toBe(false)
    expect((await checkConnect(['rpc.example:443'], 'rpc.example', 443, resolve)).allowed).toBe(false)
  })

  it('is let through when the caller allows it, dialling the answers that were checked', async () => {
    expect(await checkConnect(['*:443'], 'rpc.example', 443, resolve, undefined, ALLOWED)).toEqual({ allowed: true, addresses: ['198.18.0.5'] })
    expect(await checkConnect(['rpc.example:443'], 'rpc.example', 443, resolve, undefined, ALLOWED)).toEqual({ allowed: true, addresses: ['198.18.0.5'] })
    expect(await checkConnect(['*:443'], 'mixed.example', 443, resolve, undefined, ALLOWED)).toEqual({ allowed: true, addresses: ['93.184.216.34', '198.19.1.1'] })
  })

  it('is still refused whole when one answer of several is private or reserved otherwise', async () => {
    expect((await checkConnect(['*:443'], 'both.example', 443, resolve, undefined, ALLOWED)).allowed).toBe(false)
  })

  it('is still held to its pattern: the port and the name a pattern names', async () => {
    expect((await checkConnect(['*:443'], 'rpc.example', 80, resolve, undefined, ALLOWED)).allowed).toBe(false)
    expect((await checkConnect(['other.example:443'], 'rpc.example', 443, resolve, undefined, ALLOWED)).allowed).toBe(false)
  })
})

describe('what the allowance does not change', () => {
  it('refuses the address itself as a host, whatever the option: a literal is its own answer', async () => {
    expect((await checkConnect(['*:443'], '198.18.0.5', 443, noResolution, undefined, ALLOWED)).allowed).toBe(false)
    expect((await checkConnect(['198.19.0.1:443'], '198.18.0.5', 443, noResolution, undefined, ALLOWED)).allowed).toBe(false)
  })

  it.each([['private', '192.168.1.5'], ['private', '10.0.0.7'], ['loopback', '127.0.0.1'], ['link-local', '169.254.169.254'], ['carrier-grade', '100.64.0.9'], ['test-net', '198.51.100.7'], ['unique-local', 'fd00::5']])('refuses a name that answers a %s address', async (_kind, answer) => {
    const resolve = resolverFor({ 'rpc.example': [answer] })
    expect((await checkConnect(['*:443'], 'rpc.example', 443, resolve, undefined, ALLOWED)).allowed).toBe(false)
  })

  it('keeps a pattern that names an address as it was: the pattern, not the allowance, says the place is meant', async () => {
    expect((await checkConnect(['198.18.0.5:443'], 'rpc.example', 443, resolverFor({ 'rpc.example': ['198.18.0.5'] }))).allowed).toBe(true)
    expect((await checkConnect(['198.18.0.5:443'], 'rpc.example', 443, resolverFor({ 'rpc.example': ['198.18.0.6'] }), undefined, ALLOWED)).allowed).toBe(false)
  })
})

describe('an open connection to such an address, when its grant is replaced', () => {
  const holdsOwn = (address: string): boolean => address === OWN

  it('stays covered when the dial was let through by the allowance, and is not covered without it', () => {
    expect(connectStillAuthorised(['*:443'], 'rpc.example', '198.18.0.5', 443, { fakeIpAnswers: true, ownAddress: holdsOwn })).toBe(true)
    expect(connectStillAuthorised(['*:443'], 'rpc.example', '198.18.0.5', 443)).toBe(false)
    expect(connectStillAuthorised(['*:443'], 'rpc.example', '192.168.1.5', 443, { fakeIpAnswers: true, ownAddress: holdsOwn })).toBe(false)
    expect(connectStillAuthorised(['*:443'], '198.18.0.5', '198.18.0.5', 443, { fakeIpAnswers: true, ownAddress: holdsOwn })).toBe(false)
  })

  it('is not covered when the caller cannot say which addresses are this computer\'s, as for the dial: the allowance is the caller\'s to earn', () => {
    expect(connectStillAuthorised(['*:443'], 'rpc.example', '198.18.0.5', 443, { fakeIpAnswers: true })).toBe(false)
  })

  it('is not covered when this computer holds the address now, though the dial was let through when it did not, and a pattern that names the address still covers it', () => {
    expect(connectStillAuthorised(['*:443'], 'rpc.example', OWN, 443, { fakeIpAnswers: true, ownAddress: holdsOwn })).toBe(false)
    expect(connectStillAuthorised(['*:443'], 'rpc.example', '198.18.3.7', 443, { fakeIpAnswers: true, ownAddress: holdsOwn })).toBe(true)
    expect(connectStillAuthorised([`${OWN}:443`], 'rpc.example', OWN, 443, { fakeIpAnswers: true, ownAddress: holdsOwn })).toBe(true)
  })
})

describe('what a replacement grant makes of an open connection, as a reason', () => {
  const holdsOwn = (address: string): boolean => address === OWN

  it('says own-address only when this computer holding the address is what leaves the connection uncovered', () => {
    expect(regrantDecision(['*:443'], 'rpc.example', OWN, 443, { fakeIpAnswers: true, ownAddress: holdsOwn })).toBe('own-address')
    expect(regrantDecision(['*:443'], 'rpc.example', '198.18.3.7', 443, { fakeIpAnswers: true, ownAddress: holdsOwn })).toBe('covered')
    expect(regrantDecision([`${OWN}:443`], 'rpc.example', OWN, 443, { fakeIpAnswers: true, ownAddress: holdsOwn })).toBe('covered')
  })

  it('says uncovered when the grant would not cover the connection whatever this computer holds, and for every other private address', () => {
    expect(regrantDecision(['other.example:443'], 'rpc.example', OWN, 443, { fakeIpAnswers: true, ownAddress: holdsOwn })).toBe('uncovered')
    expect(regrantDecision(['*:80'], 'rpc.example', OWN, 443, { fakeIpAnswers: true, ownAddress: holdsOwn })).toBe('uncovered')
    expect(regrantDecision(['*:443'], 'rpc.example', '192.168.1.5', 443, { fakeIpAnswers: true, ownAddress: holdsOwn })).toBe('uncovered')
    expect(regrantDecision(['*:443'], OWN, OWN, 443, { fakeIpAnswers: true, ownAddress: holdsOwn })).toBe('uncovered')
    expect(regrantDecision(['*:443'], 'rpc.example', OWN, 443, { fakeIpAnswers: true })).toBe('uncovered')
    expect(regrantDecision(['*:443'], 'rpc.example', OWN, 443)).toBe('uncovered')
  })
})

describe('a name that answers an address of the range that this computer holds', () => {
  const resolve = resolverFor({ 'tunnel.example': [OWN], 'rpc.example': ['198.18.3.7'], 'mixed.example': ['198.18.3.7', OWN] })

  it('is refused as an answer of this computer, and one that another host of the range holds passes', async () => {
    expect(await checkConnect(['*:443'], 'tunnel.example', 443, resolve, undefined, ALLOWED)).toEqual({ allowed: false, code: 'denied', reason: 'own-address', checked: [OWN] })
    expect(await checkConnect(['tunnel.example:443'], 'tunnel.example', 443, resolve, undefined, ALLOWED)).toMatchObject({ allowed: false, reason: 'own-address' })
    expect(await checkConnect(['*:443'], 'rpc.example', 443, resolve, undefined, ALLOWED)).toEqual({ allowed: true, addresses: ['198.18.3.7'] })
  })

  it('is refused whole when one answer of several is this computer\'s', async () => {
    expect((await checkConnect(['*:443'], 'mixed.example', 443, resolve, undefined, ALLOWED)).allowed).toBe(false)
  })

  it('is asked about the fake-IP answers only, and every time the check runs', async () => {
    const asked: string[] = []
    const ownAddress = (address: string): boolean => { asked.push(address); return false }
    await checkConnect(['*:443'], 'pub.example', 443, resolverFor({ 'pub.example': ['93.184.216.34'] }), undefined, { fakeIpAnswers: true, ownAddress })
    expect(asked).toEqual([])
    await checkConnect(['*:443'], 'rpc.example', 443, resolve, undefined, { fakeIpAnswers: true, ownAddress })
    await checkConnect(['*:443'], 'rpc.example', 443, resolve, undefined, { fakeIpAnswers: true, ownAddress })
    expect(asked).toEqual(['198.18.3.7', '198.18.3.7'])
  })

  it('is refused for every fake-IP answer when the caller cannot say which addresses are this computer\'s: the allowance is the caller\'s to earn', async () => {
    expect((await checkConnect(['*:443'], 'rpc.example', 443, resolve, undefined, { fakeIpAnswers: true })).allowed).toBe(false)
  })

  it('keeps a pattern that names the address as it was: the grant says that place is meant', async () => {
    expect(await checkConnect([`${OWN}:443`], 'tunnel.example', 443, resolve, undefined, ALLOWED)).toEqual({ allowed: true, addresses: [OWN] })
  })

  it('is reported as own-address only when the allowance was what refused it: a grant that names another address says no-pattern-match', async () => {
    expect(await checkConnect(['198.18.0.2:443'], 'tunnel.example', 443, resolve, undefined, ALLOWED)).toMatchObject({ allowed: false, reason: 'no-pattern-match' })
  })
})
