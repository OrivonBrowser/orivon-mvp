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
    for (const message of ['net::ERR_INTERNET_DISCONNECTED', 'net::ERR_DNS_TIMED_OUT', 'net::ERR_DNS_SERVER_FAILED', 'Failed to resolve host']) {
      await expect(lookedUpDirect(async () => { throw new Error(message) }), message).rejects.toThrow(message)
    }
    await expect(lookedUpDirect(async () => { throw 'not an error' })).rejects.toBe('not an error')
  })
})
