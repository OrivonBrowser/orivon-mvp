// A direct lookup tells a name that does not exist (an empty answer) from a lookup that did not finish (a rejection): the first is "Nothing here" for a name of the engine, the second never is.

import { describe, expect, it } from 'vitest'
import { lookedUpDirect } from '../direct-lookup.js'

describe('the direct lookup', () => {
  it('is the addresses the resolver gave, in its order', async () => {
    expect(await lookedUpDirect(async () => ({ endpoints: [{ address: '93.184.216.34' }, { address: '2606:2800:220:1::1' }] }))).toEqual(['93.184.216.34', '2606:2800:220:1::1'])
  })

  it('is an empty answer when the resolver says no DNS has the name, however Electron words it', async () => {
    for (const message of ['net::ERR_NAME_NOT_RESOLVED', 'ERR_NAME_NOT_RESOLVED', 'Error: net::ERR_NAME_NOT_RESOLVED (-105)']) {
      expect(await lookedUpDirect(async () => { throw new Error(message) }), message).toEqual([])
    }
  })

  it('is a rejection for every other failure, so a lookup that did not finish is never read as a name that does not exist', async () => {
    for (const message of ['net::ERR_INTERNET_DISCONNECTED', 'Failed to resolve host']) {
      await expect(lookedUpDirect(async () => { throw new Error(message) }), message).rejects.toThrow(message)
    }
    await expect(lookedUpDirect(async () => { throw 'not an error' })).rejects.toBe('not an error')
  })

  // What Electron 44.9.3 (Chromium 152) rejected `session.resolveHost` with on Linux, against a DNS server of the test's own: Secure DNS to a DNS-over-HTTPS server, the OS resolver (getaddrinfo) and
  // the built-in resolver without Secure DNS. A server that answers a name does not exist gives `ERR_NAME_NOT_RESOLVED` on all three, and each way of a lookup not finishing gives a code of its own (a FORMERR answer is the exception: the OS and the built-in resolver word it
  // as `ERR_NAME_NOT_RESOLVED`, which `src/main/route/DESIGN.md` names as a boundary).
  it.each([
    ['Secure DNS: SERVFAIL', 'net::ERR_DNS_SERVER_FAILURE'],
    ['Secure DNS: REFUSED', 'net::ERR_DNS_REFUSED'],
    ['Secure DNS: FORMERR', 'net::ERR_DNS_FORMAT_ERROR'],
    ['Secure DNS: the server never answers (after 12 s)', 'net::ERR_DNS_TIMED_OUT'],
    ['Secure DNS: an HTTP failure of the server', 'net::ERR_DNS_MALFORMED_RESPONSE'],
    ['OS resolver and built-in resolver: SERVFAIL, REFUSED, or no answer', 'net::ERR_NAME_RESOLUTION_FAILED']
  ])('rejects a lookup that did not finish as Electron 44 words it: %s', async (_case, message) => {
    await expect(lookedUpDirect(async () => { throw new Error(message) }), message).rejects.toThrow(message)
  })

  // What the same probe gave on macOS (Electron 44.9.3, Chromium 152.0.7977.167, arm64), where DNS is plain: the OS resolver and the built-in resolver without Secure DNS gave the same word for each case, and
  // it is the word for a name that does not exist. A name that does not exist, NODATA and FORMERR agree with Linux; a SERVFAIL, a REFUSED and a resolver that never answers (30 s) do not, where Linux says
  // `ERR_NAME_RESOLUTION_FAILED`. They are documented as measured, not as wanted: on macOS a failing resolver reads as "no such name" here, which `src/main/route/DESIGN.md` names as a provisional boundary.
  // A change that tells the two apart (a check that the resolver answers a known name first) replaces the last three cases, and the Windows ones below.
  it.each([
    ['NXDOMAIN', 'net::ERR_NAME_NOT_RESOLVED'],
    ['NODATA', 'net::ERR_NAME_NOT_RESOLVED'],
    ['FORMERR', 'net::ERR_NAME_NOT_RESOLVED']
  ])('reads %s as no such name on macOS, as it does on Linux', async (_case, message) => {
    expect(await lookedUpDirect(async () => { throw new Error(message) }), message).toEqual([])
  })

  it.each([
    ['SERVFAIL', 'net::ERR_NAME_NOT_RESOLVED', 'net::ERR_NAME_RESOLUTION_FAILED'],
    ['REFUSED', 'net::ERR_NAME_NOT_RESOLVED', 'net::ERR_NAME_RESOLUTION_FAILED'],
    ['a resolver that never answers (30 s)', 'net::ERR_NAME_NOT_RESOLVED', 'net::ERR_NAME_RESOLUTION_FAILED']
  ])('reads %s as no such name on macOS, where Linux rejects it', async (_case, macOS, linux) => {
    expect(await lookedUpDirect(async () => { throw new Error(macOS) }), macOS).toEqual([])
    await expect(lookedUpDirect(async () => { throw new Error(linux) }), linux).rejects.toThrow(linux)
  })

  // What the same probe gave on Windows (Electron 44.9.3, Chromium 152.0.7977.167, x64), DNS plain: the built-in resolver, with an answered name resolving, and the OS resolver, which gave the same words
  // but also read the answered name as not found (so its words are unconfirmed). A SERVFAIL agrees with Linux; a REFUSED and a resolver that never answers (12 to 15 s) read as a name that does not exist.
  it('reads a SERVFAIL as a lookup that did not finish on Windows, as on Linux', async () => {
    await expect(lookedUpDirect(async () => { throw new Error('net::ERR_NAME_RESOLUTION_FAILED') })).rejects.toThrow('net::ERR_NAME_RESOLUTION_FAILED')
  })

  it.each([
    ['REFUSED', 'net::ERR_NAME_NOT_RESOLVED'],
    ['a resolver that never answers (12 to 15 s)', 'net::ERR_NAME_NOT_RESOLVED']
  ])('reads %s as no such name on Windows, where Linux rejects it', async (_case, windows) => {
    expect(await lookedUpDirect(async () => { throw new Error(windows) }), windows).toEqual([])
  })
})
