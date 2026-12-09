// The reader's page reads the lookup-service switch from the offer its host is lent, and reads anything but a plain "on" as off.
import { describe, expect, it } from 'vitest'
import { OFFER_VALUES } from '../../../../integrations/host-offer-wire.js'
import { LOOKUP_OFF, LOOKUP_ON, LOOKUP_SERVICE_VALUE } from '../../lookup-service-offer.js'
import { lookupSwitch, lookupServiceOn } from '../lookup-switch.js'
import type { OfferFetch } from '../lookup-switch.js'

const offered = (values: unknown, status = 200): OfferFetch => async () => ({ status, json: async () => ({ files: [], values }) })

describe('the lookup-service switch as the reader\'s page reads it', () => {
  it('is on only when the offer says on, and asks the offer\'s list', async () => {
    const asked: string[] = []
    const ask: OfferFetch = async (path) => { asked.push(path); return await offered({ [LOOKUP_SERVICE_VALUE]: LOOKUP_ON })(path) }
    expect(await lookupServiceOn(ask)).toBe(true)
    expect(asked).toEqual([OFFER_VALUES])
    expect(await lookupServiceOn(offered({ [LOOKUP_SERVICE_VALUE]: LOOKUP_OFF }))).toBe(false)
  })

  it('is off for every answer that is not a plain on: no offer, one not ready or failed, a text that is not the package\'s word, a body that is not an offer, a request that fails', async () => {
    for (const status of [404, 503, 409, 500]) expect(await lookupServiceOn(offered({ [LOOKUP_SERVICE_VALUE]: LOOKUP_ON }, status)), String(status)).toBe(false)
    for (const values of [{}, { [LOOKUP_SERVICE_VALUE]: 'ON' }, { [LOOKUP_SERVICE_VALUE]: true }, { other: LOOKUP_ON }, null, 'on', ['on']]) expect(await lookupServiceOn(offered(values)), JSON.stringify(values)).toBe(false)
    expect(await lookupServiceOn(async () => ({ status: 200, json: async () => null }))).toBe(false)
    expect(await lookupServiceOn(async () => ({ status: 200, json: async () => { throw new SyntaxError('not json') } }))).toBe(false)
    expect(await lookupServiceOn(async () => { throw new TypeError('failed to fetch') })).toBe(false)
  })

  it('is off until the page has asked, and follows the offer at each ask', async () => {
    let answer: unknown = LOOKUP_ON
    const reading = lookupSwitch(async (path) => await offered({ [LOOKUP_SERVICE_VALUE]: answer })(path))
    expect(reading.allowed()).toBe(false)
    await reading.refresh()
    expect(reading.allowed()).toBe(true)
    answer = LOOKUP_OFF
    expect(reading.allowed()).toBe(true)
    await reading.refresh()
    expect(reading.allowed()).toBe(false)
  })

  it('goes off again when the offer can no longer be read', async () => {
    let up = true
    const reading = lookupSwitch(async (path) => { if (!up) throw new TypeError('down'); return await offered({ [LOOKUP_SERVICE_VALUE]: LOOKUP_ON })(path) })
    await reading.refresh()
    expect(reading.allowed()).toBe(true)
    up = false
    await reading.refresh()
    expect(reading.allowed()).toBe(false)
  })
})
