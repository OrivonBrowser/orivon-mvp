import { afterEach, describe, expect, it } from 'vitest'
import { ADDRESSES, ProtocolAddresses } from '../../../protocols/address.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'
import { loadTarget } from '../../browsing/load-target.js'
import { shownAt } from '../../browsing/shown-name.js'
import { formatOriginForDisplay } from '../../consent/grant-prompt-origin.js'

// The address table is one process-wide instance that the verifier's subsystem and the claim feed fill: a reader that builds a table of its own holds none of
// what they put in it, so it reads a claimed scheme as unclaimed. Each reader below is asked about a scheme claimed, and a name learned, through the shared table only.
const CLAIM = { scheme: 'fixproto', followsNames: false, by: { row: 'rfixproto', name: 'Fixture' } }
const HOST = 'https://hello.fixproto.orivon'
const JUDGED = 'address:fixproto://hello'

afterEach(() => {
  ADDRESSES.claimSchemes([])
  ADDRESSES.learnSchemes(() => undefined)
  routeNothing()
})

describe('the shared address table', () => {
  it('serves a scheme a claim names to every reader of the table, and to none once the claim ends', () => {
    expect(loadTarget('fixproto://hello/').by).toBe('as-written')
    expect(shownAt(HOST, JUDGED, false)).toEqual({ kind: 'unnamed' })
    expect(formatOriginForDisplay(HOST)).toBe(HOST)

    ADDRESSES.claimSchemes([CLAIM])

    expect(loadTarget('fixproto://hello/')).toEqual({ url: 'https://fixproto.orivon/hello/', by: 'served' })
    expect(shownAt(HOST, JUDGED, false)).toEqual({ kind: 'own-address' })
    expect(formatOriginForDisplay(HOST)).toBe('fixproto://hello')
    expect(ADDRESSES.displayUrl(`${HOST}/x`)).toBe('fixproto://hello/x')

    ADDRESSES.claimSchemes([])

    expect(loadTarget('fixproto://hello/').by).toBe('as-written')
    expect(shownAt(HOST, JUDGED, false)).toEqual({ kind: 'unnamed' })
    expect(formatOriginForDisplay(HOST)).toBe(HOST)
  })

  it('shows a top-level-domain name under the scheme the verifier learned for it, in every reader of the table', () => {
    routeDomains('eth')
    expect(ADDRESSES.displayUrl('https://bisq.eth/')).toBe('bisq.eth')
    expect(formatOriginForDisplay('https://bisq.eth')).toBe('bisq.eth')

    ADDRESSES.learnSchemes((name) => name === 'bisq.eth' ? 'fixproto' : undefined)

    expect(ADDRESSES.displayUrl('https://bisq.eth/')).toBe('fixproto://bisq.eth/')
    expect(formatOriginForDisplay('https://bisq.eth')).toBe('fixproto://bisq.eth')
  })

  it('serves no name of its own: a name under a top-level domain is no served name until the name router holds it', () => {
    expect(ADDRESSES.servedName('vitalik.eth')).toBeUndefined()
    expect(ADDRESSES.servedName('app.linagee.og')).toBeUndefined()
  })

  it('is not the table of a reader that builds its own: that one holds no claim the shared table was given', () => {
    ADDRESSES.claimSchemes([CLAIM])
    const own = new ProtocolAddresses([])
    expect(ADDRESSES.servesScheme('fixproto')).toBe(true)
    expect(own.servesScheme('fixproto')).toBe(false)
    expect(own.servedUrl('fixproto://hello/')).toBeUndefined()
  })
})
