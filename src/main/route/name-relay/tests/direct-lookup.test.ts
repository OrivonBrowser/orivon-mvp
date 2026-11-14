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
  // as `ERR_NAME_NOT_RESOLVED`, which `src/main/route/README.md` names as a boundary).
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
})
