import { afterEach, describe, expect, it } from 'vitest'
import { OFFER_REPORT, MAX_REPORT_TEXT } from '../../../integrations/host-offer-wire.js'
import { clearHostOffers, hostReportOf, lendHostReport } from '../host-offer-hook.js'
import { reportOf, withReport } from '../host-offer.js'
import type { PageReport } from '../host-offer.js'

const OWN = 'https://report.example'

const next = async (): Promise<Response> => new Response('the bundle', { status: 200 })
const post = (handler: ReturnType<typeof withReport>, body: unknown, init: RequestInit = {}, path = OFFER_REPORT, origin = OWN): Promise<Response> =>
  handler(new Request(`${origin}${path}`, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), ...init }))

afterEach(() => { clearHostOffers() })

describe('the door a page reports through', () => {
  it('hands the page\'s own report to its package and answers 204', async () => {
    const taken: PageReport[] = []
    const handler = withReport(next, OWN, (report) => { taken.push(report) })
    const answer = await post(handler, { report: { keepAnnounced: false, publishRelay: '', port: 51234 } })
    expect(answer.status).toBe(204)
    expect(taken).toEqual([{ keepAnnounced: false, publishRelay: '', port: 51234 }])
  })

  it('takes nothing that is not an object of short scalar values', async () => {
    const taken: PageReport[] = []
    const handler = withReport(next, OWN, (report) => { taken.push(report) })
    for (const body of ['not json', [], { report: [] }, { report: null }, { report: { nested: { a: 1 } } }, { report: { long: 'x'.repeat(MAX_REPORT_TEXT + 1) } }, { report: { infinite: Number.POSITIVE_INFINITY } }, { report: Object.fromEntries(Array.from({ length: 33 }, (_item, index) => [`k${String(index)}`, 1])) }]) {
      expect((await post(handler, body)).status).toBe(400)
    }
    expect((await post(handler, 'x'.repeat(5000))).status).toBe(413)
    expect(taken).toEqual([])
  })

  it('answers only a POST of the page\'s own fetch, and leaves every other request to the host', async () => {
    const taken: PageReport[] = []
    const handler = withReport(next, OWN, (report) => { taken.push(report) })
    expect((await post(handler, { report: {} }, { headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403)
    expect((await post(handler, { report: {} }, { headers: { origin: 'https://other.example' } })).status).toBe(403)
    expect((await handler(new Request(`${OWN}${OFFER_REPORT}`))).status).toBe(404)
    expect(await (await post(handler, { report: {} }, {}, '/index.html')).text()).toBe('the bundle')
    expect(await (await post(handler, { report: {} }, {}, OFFER_REPORT, 'https://other.example')).text()).toBe('the bundle')
    expect(taken).toEqual([])
  })

  it('answers 500 when the package fails, and tells the page nothing of why', async () => {
    const handler = withReport(next, OWN, () => { throw new Error('secret reason') })
    const answer = await post(handler, { report: {} })
    expect(answer.status).toBe(500)
    expect(await answer.text()).toBe('')
  })

  it('is lent to a host by the package and forgotten with the offers', () => {
    expect(hostReportOf('integration:a')).toBeUndefined()
    const take = (): void => {}
    lendHostReport('integration:a', take)
    expect(hostReportOf('integration:a')).toBe(take)
    clearHostOffers()
    expect(hostReportOf('integration:a')).toBeUndefined()
  })

  it('reads a report body into its values, or nothing', () => {
    expect(reportOf('{"report":{"a":true,"b":"x","c":1}}')).toEqual({ a: true, b: 'x', c: 1 })
    expect(reportOf('{"a":true}')).toBeUndefined()
  })
})
