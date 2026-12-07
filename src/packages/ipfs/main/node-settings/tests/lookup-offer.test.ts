// The package lends its reader's host the lookup-service switch, and the host's own answer carries the switch as the person left it, at each ask.
import { afterEach, describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../../../broker/policy/principal.js'
import { clearHostOffers, hostOfferOf } from '../../../../../main/integration-host/host-offer-hook.js'
import { withOffer } from '../../../../../main/integration-host/host-offer.js'
import type { HostOffer } from '../../../../../main/integration-host/host-offer.js'
import type { AppRequestHandler } from '../../../../../loader/serve/serve.js'
import { IPFS_DECLARATION_ID } from '../../../integration/declaration.js'
import { lookupSwitch } from '../../../integration/lookup-switch.js'
import { LOOKUP_OFF, LOOKUP_ON, LOOKUP_SERVICE_VALUE } from '../../../lookup-service-offer.js'
import { createNodeSettings } from '../node-settings.js'
import { lendLookupService, lookupServiceOffer } from '../lookup-offer.js'

const ORIGIN = 'https://ipfs.example'
const NOTHING: AppRequestHandler = async () => new Response('the bundle', { status: 200 })

afterEach(() => { clearHostOffers() })

/** The host of the reader as it starts: the maker is asked once, and the handler serves its answer. */
async function startedHost (settings: { readonly lookupService: () => boolean }): Promise<AppRequestHandler> {
  const make = lookupServiceOffer(settings)
  return withOffer(NOTHING, ORIGIN, await make() as HostOffer, make)
}

const listOf = async (handler: AppRequestHandler): Promise<unknown> => await (await handler(new Request(`${ORIGIN}/.orivon-offer/index`))).json()

describe('the lookup-service switch lent to the reader', () => {
  it('is lent to the reader\'s principal alone, the package\'s other declarations and every other origin being lent nothing', () => {
    lendLookupService(ORIGIN, createNodeSettings(undefined))
    const reader = integrationPrincipal(ORIGIN, IPFS_DECLARATION_ID) as string
    expect(hostOfferOf(reader)).toBeDefined()
    expect(hostOfferOf(integrationPrincipal(ORIGIN, 'ipfs-node') as string)).toBeUndefined()
    expect(hostOfferOf(integrationPrincipal('https://other.example', IPFS_DECLARATION_ID) as string)).toBeUndefined()
  })

  it('says on while the switch is on, and off once the person turned it off, in the answer of a host that was already running', async () => {
    const settings = createNodeSettings(undefined)
    const handler = await startedHost(settings)
    expect(await listOf(handler)).toEqual({ files: [], values: { [LOOKUP_SERVICE_VALUE]: LOOKUP_ON } })
    settings.set('lookupService', false)
    expect(await listOf(handler)).toEqual({ files: [], values: { [LOOKUP_SERVICE_VALUE]: LOOKUP_OFF } })
    settings.set('lookupService', true)
    expect(await listOf(handler)).toEqual({ files: [], values: { [LOOKUP_SERVICE_VALUE]: LOOKUP_ON } })
  })

  it('reads off at a start when the person had turned the switch off before it', async () => {
    const settings = createNodeSettings(undefined)
    settings.set('lookupService', false)
    expect(await listOf(await startedHost(settings))).toEqual({ files: [], values: { [LOOKUP_SERVICE_VALUE]: LOOKUP_OFF } })
  })

  it('offers no file, and a page that said it was done reads the switch as off from then on: the offer is over and the page asks the bundle', async () => {
    const handler = await startedHost(createNodeSettings(undefined))
    expect((await handler(new Request(`${ORIGIN}/.orivon-offer/file?path=anything`))).status).toBe(404)
    expect((await handler(new Request(`${ORIGIN}/.orivon-offer/done`, { method: 'POST', body: JSON.stringify({ ok: true, files: [] }) }))).status).toBe(204)
    const reading = lookupSwitch(async (path) => await handler(new Request(`${ORIGIN}${path}`)))
    await reading.refresh()
    expect(reading.allowed()).toBe(false)
  })

  it('reaches the page as the switch the page reads: the page asked through the host\'s own answer', async () => {
    const settings = createNodeSettings(undefined)
    const handler = await startedHost(settings)
    const reading = lookupSwitch(async (path) => await handler(new Request(`${ORIGIN}${path}`)))
    await reading.refresh()
    expect(reading.allowed()).toBe(true)
    settings.set('lookupService', false)
    await reading.refresh()
    expect(reading.allowed()).toBe(false)
  })
})
