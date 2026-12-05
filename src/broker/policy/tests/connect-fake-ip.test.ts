import { describe, expect, it } from 'vitest'
import { isFakeIpAnswer } from '../address.js'
import { checkConnect, connectStillAuthorised } from '../connect.js'
import { noResolution, resolverFor } from './connect.test-helpers.js'

// A proxy that runs on this computer in fake-IP mode answers every name with an address in 198.18.0.0/15 and routes by the name it was asked for. A name-bound check of a host instance's net may
// accept such an answer; a literal address, a site's own `connect`, and every other reserved or private range keep being refused. The check takes the allowance as an option no caller gets by default.
const ALLOWED = { fakeIpAnswers: true } as const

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
  it('stays covered when the dial was let through by the allowance, and is not covered without it', () => {
    expect(connectStillAuthorised(['*:443'], 'rpc.example', '198.18.0.5', 443, true)).toBe(true)
    expect(connectStillAuthorised(['*:443'], 'rpc.example', '198.18.0.5', 443)).toBe(false)
    expect(connectStillAuthorised(['*:443'], 'rpc.example', '192.168.1.5', 443, true)).toBe(false)
    expect(connectStillAuthorised(['*:443'], '198.18.0.5', '198.18.0.5', 443, true)).toBe(false)
  })
})
