import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AGENT_ORIGIN } from '../../../builtin-agent/declaration.js'
import { integrationPrincipal, PAYMENTS_PRINCIPAL, type Principal } from '../../../broker/policy/principal.js'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import { ethOnTheIntegrationPath, noNamesOnThePath } from '../../integrations/tests/ens-row.test-helpers.js'
import type { ServedParties } from '../../standards/standard-router.js'
import { askingFor, isOwnSend, originOf, payerOf, placeOf, rootOf } from '../asking-place.js'
import type { PlaceDeps } from '../asking-place.js'
import { ownSendPayer } from '../own-send-origin.js'
import { OWN_SEND_ORIGIN } from '../send-book.js'

const SITE = 'https://shop.example' as Principal
const OTHER = 'https://other.example' as Principal
const INTEGRATION = 'integration:https://attila.example#scores' as Principal
const INTERNAL = 'internal:browser' as Principal

const tab = { alive: true, origin: SITE as string }
const deps = (known: Map<number, typeof tab> = new Map()): PlaceDeps => ({
  contentsById: (id) => known.get(id),
  stillOnContents: (contents, key) => { const held = contents as typeof tab; return held.alive && held.origin === key }
})
const page = (contents: unknown, origin: string): NonNullable<ServedParties['page']> => ({ contents: () => contents, stillOn: (key: string) => key === origin }) as unknown as NonNullable<ServedParties['page']>

describe('where a signature is asked', () => {
  it('is the page\'s own tab for a site, while the page is still on the site', () => {
    const contents = { id: 1 }
    const place = placeOf({ caller: SITE, page: page(contents, SITE) }, deps())
    expect(place).toMatchObject({ kind: 'tab', contents, root: SITE })
    expect(place.kind === 'tab' && place.stillOn()).toBe(true)
  })

  it('is the tab of the sender for a chain an integration serves for a site, with the origin checked on the contents', () => {
    const held = { alive: true, origin: SITE as string }
    const place = placeOf({ caller: INTEGRATION, onBehalfOf: SITE, sender: 7 }, deps(new Map([[7, held]])))
    expect(place).toMatchObject({ kind: 'tab', contents: held, root: SITE })
    expect(place.kind === 'tab' && place.stillOn()).toBe(true)
    held.origin = OTHER
    expect(place.kind === 'tab' && place.stillOn()).toBe(false)
  })

  it('is nowhere when the sender is gone, was never a tab, or the chain has no page', () => {
    expect(placeOf({ caller: INTEGRATION, onBehalfOf: SITE, sender: 7 }, deps())).toEqual({ kind: 'none' })
    expect(placeOf({ caller: SITE }, deps())).toEqual({ kind: 'none' })
    expect(placeOf({ caller: SITE, page: page(undefined, SITE) }, deps())).toEqual({ kind: 'none' })
  })

  it('is anchored only for a chain with an integration at its root, and nowhere for an internal caller', () => {
    expect(placeOf({ caller: INTEGRATION }, deps())).toEqual({ kind: 'anchored', principal: INTEGRATION })
    expect(placeOf({ caller: INTERNAL }, deps())).toEqual({ kind: 'none' })
    expect(placeOf({ caller: INTEGRATION, onBehalfOf: INTERNAL }, deps())).toEqual({ kind: 'none' })
  })

  it('is anchored for the payments caller only when main told it no tab caused the leg, and for no other caller', () => {
    const PAYMENTS = 'internal:payments' as Principal
    const background = { caller: PAYMENTS, onBehalfOf: SITE, internal: true as const, background: true as const }
    expect(placeOf(background, deps())).toEqual({ kind: 'anchored', principal: SITE, payment: true })
    expect(placeOf({ ...background, background: undefined } as never, deps())).toEqual({ kind: 'none' })
    expect(placeOf({ ...background, internal: undefined } as never, deps())).toEqual({ kind: 'none' })
    expect(placeOf({ ...background, sender: 7 }, deps())).toEqual({ kind: 'none' })
    expect(placeOf({ ...background, caller: INTERNAL }, deps())).toEqual({ kind: 'none' })
    expect(placeOf({ caller: SITE, onBehalfOf: SITE, internal: true, background: true }, deps())).toEqual({ kind: 'none' })
    expect(placeOf({ ...background, onBehalfOf: undefined } as never, deps())).toEqual({ kind: 'none' })
  })

  it('takes the root from the chain, not from the caller', () => {
    expect(rootOf({ caller: INTEGRATION, onBehalfOf: SITE })).toBe(SITE)
    expect(rootOf({ caller: SITE })).toBe(SITE)
    expect(originOf(INTEGRATION)).toBe('https://attila.example')
    expect(originOf(SITE)).toBe('https://shop.example')
    expect(originOf(INTERNAL)).toBeUndefined()
  })
})

describe('who the sheet names', () => {
  it('names a payment in progress by the site it pays, never by the browser or an integration', async () => {
    const place = { kind: 'anchored', principal: SITE, payment: true } as const
    expect(await askingFor(place, { caller: 'internal:payments', onBehalfOf: SITE }, async () => ({ level: null }))).toEqual({ asker: { kind: 'internal', label: 'A payment in progress (shop.example)' } })
  })

  const score = async (): Promise<{ level: 3, provider: string }> => ({ level: 3, provider: 'Attila' })

  it('names a site that asks for itself with its score', async () => {
    const parties = { caller: SITE, page: page({}, SITE) }
    const asking = await askingFor(placeOf(parties, deps()), parties, score)
    expect(asking).toEqual({ asker: { kind: 'site', origin: SITE, scoreLevel: 3, provider: 'Attila' } })
  })

  it('names the site with no level when the score does not answer', async () => {
    const parties = { caller: SITE, page: page({}, SITE) }
    const asking = await askingFor(placeOf(parties, deps()), parties, async () => { throw new Error('no provider') })
    expect(asking).toEqual({ asker: { kind: 'site', origin: SITE, scoreLevel: null } })
  })

  it('names an integration working for a site as the integration, with the site beside it and no score of the site on its word', async () => {
    const held = { alive: true, origin: SITE as string }
    const parties = { caller: INTEGRATION, onBehalfOf: SITE, sender: 3 }
    const asking = await askingFor(placeOf(parties, deps(new Map([[3, held]]))), parties, score)
    expect(asking).toEqual({ asker: { kind: 'internal', label: 'The integration from https://attila.example' }, onBehalfOf: SITE })
  })

  it('names an anchored integration by its origin', async () => {
    const parties = { caller: INTEGRATION }
    const asking = await askingFor(placeOf(parties, deps()), parties, score)
    expect(asking.asker).toEqual({ kind: 'internal', label: 'The integration from https://attila.example' })
  })
})

describe('the spelling of the site the sheet names', () => {
  const NAME = 'https://id.orivonstack.eth' as Principal
  const NAME_INTEGRATION = 'integration:https://id.orivonstack.eth#scores' as Principal
  const score = async (): Promise<{ level: 3 }> => ({ level: 3 })
  const learnIpfs = (): void => { BUILTIN_ADDRESSES.learnSchemes(() => 'ipfs') }

  // A `.eth` name is one the verifier serves once a resolver of `.eth` is on the integration path, as the registry puts it there in a running browser.
  beforeEach(ethOnTheIntegrationPath)
  afterEach(() => { BUILTIN_ADDRESSES.learnSchemes(() => undefined); noNamesOnThePath() })

  it('is the address the person reads in the address bar, while the place keeps the origin every grant and decision is made under', async () => {
    learnIpfs()
    const parties = { caller: NAME, page: page({}, NAME) }
    const place = placeOf(parties, deps())
    expect(place).toMatchObject({ kind: 'tab', root: NAME })
    expect(await askingFor(place, parties, score)).toEqual({ asker: { kind: 'site', origin: 'ipfs://id.orivonstack.eth', scoreLevel: 3 } })
  })

  it('is the origin itself where the address bar shows it as it is: a name whose network is not learned, and any other site', async () => {
    const parties = { caller: NAME, page: page({}, NAME) }
    expect(await askingFor(placeOf(parties, deps()), parties, score)).toMatchObject({ asker: { origin: 'id.orivonstack.eth' } })
    learnIpfs()
    const shop = { caller: SITE, page: page({}, SITE) }
    expect(await askingFor(placeOf(shop, deps()), shop, score)).toMatchObject({ asker: { origin: SITE } })
  })

  it('is the address of the site an integration works for and of the integration, in both lines of the sheet', async () => {
    learnIpfs()
    const held = { alive: true, origin: NAME as string }
    const parties = { caller: INTEGRATION, onBehalfOf: NAME, sender: 3 }
    const nested = await askingFor(placeOf(parties, { ...deps(new Map([[3, held]])) }), parties, score)
    expect(nested).toEqual({ asker: { kind: 'internal', label: 'The integration from https://attila.example' }, onBehalfOf: 'ipfs://id.orivonstack.eth' })
    const anchored = await askingFor(placeOf({ caller: NAME_INTEGRATION }, deps()), { caller: NAME_INTEGRATION }, score)
    expect(anchored.asker).toEqual({ kind: 'internal', label: 'The integration from ipfs://id.orivonstack.eth' })
  })
})

describe('how the sheet names the agent that comes with the browser', () => {
  const AGENT = integrationPrincipal(AGENT_ORIGIN, 'agent') as Principal
  const score = async (): Promise<{ level: 3 }> => ({ level: 3 })

  it('names it by its name and that it comes with Orivon, whether it is anchored or the chain\'s root, and never by the origin it is served from', async () => {
    const anchored = await askingFor(placeOf({ caller: AGENT }, deps()), { caller: AGENT }, score)
    expect(anchored.asker).toEqual({ kind: 'internal', label: 'Orivon AI agent (comes with Orivon)' })
    const chain = { caller: PAYMENTS_PRINCIPAL, onBehalfOf: AGENT }
    const worked = await askingFor(placeOf(chain, deps()), chain, score)
    expect(worked.asker).toEqual({ kind: 'internal', label: 'Orivon AI agent (comes with Orivon)' })
    expect(JSON.stringify([anchored, worked])).not.toContain('orivon.invalid')
  })
})

describe('where a send made in the wallet page is asked, and who the sheet names', () => {
  const PAYMENTS = 'internal:payments' as Principal
  const own = { caller: PAYMENTS, onBehalfOf: OWN_SEND_ORIGIN, internal: true as const }
  const score = async (): Promise<{ level: 3 }> => ({ level: 3 })

  it('is the tab of the page for the payments caller, while the tab is still on the wallet page', () => {
    const held = { alive: true, origin: OWN_SEND_ORIGIN as string }
    const place = placeOf({ ...own, sender: 7 }, deps(new Map([[7, held]])))
    expect(place).toMatchObject({ kind: 'tab', contents: held, root: OWN_SEND_ORIGIN })
    expect(place.kind === 'tab' && place.stillOn()).toBe(true)
    held.origin = SITE
    expect(place.kind === 'tab' && place.stillOn()).toBe(false)
  })

  it('is anchored as a payment when main told the payments no tab caused the leg, and nowhere without a page or that word', () => {
    expect(placeOf({ ...own, background: true }, deps())).toEqual({ kind: 'anchored', principal: OWN_SEND_ORIGIN, payment: true })
    expect(placeOf(own, deps())).toEqual({ kind: 'none' })
    expect(placeOf({ ...own, sender: 7 }, deps())).toEqual({ kind: 'none' })
  })

  it('is nowhere for any other caller that names the send origin, and for a payments call that was not made by main', () => {
    expect(placeOf({ ...own, caller: INTERNAL, background: true }, deps())).toEqual({ kind: 'none' })
    expect(placeOf({ ...own, caller: SITE, background: true }, deps())).toEqual({ kind: 'none' })
    expect(placeOf({ ...own, caller: INTEGRATION, background: true }, deps())).toEqual({ kind: 'none' })
    expect(placeOf({ ...own, internal: undefined, background: true } as never, deps())).toEqual({ kind: 'none' })
  })

  it('names the wallet as the asker of a sheet on the page\'s tab', async () => {
    const held = { alive: true, origin: OWN_SEND_ORIGIN as string }
    const parties = { ...own, sender: 7 }
    const asking = await askingFor(placeOf(parties, deps(new Map([[7, held]]))), parties, score)
    expect(asking).toEqual({ asker: { kind: 'internal', label: 'Your wallet' } })
  })

  it('names an anchored send as a send from the wallet, and a payment of a site as before', async () => {
    const parties = { ...own, background: true as const }
    expect(await askingFor(placeOf(parties, deps()), parties, score)).toEqual({ asker: { kind: 'internal', label: 'A send from your wallet' } })
    const site = { caller: PAYMENTS, onBehalfOf: SITE, internal: true as const, background: true as const }
    expect(await askingFor(placeOf(site, deps()), site, score)).toEqual({ asker: { kind: 'internal', label: 'A payment in progress (shop.example)' } })
  })

  it('places and names a send whose payer carries its token as the wallet page, never as one send', async () => {
    const held = { alive: true, origin: OWN_SEND_ORIGIN as string }
    const payer = { ...own, onBehalfOf: ownSendPayer('send-token') }
    expect(rootOf(payer)).toBe(OWN_SEND_ORIGIN)
    expect(payerOf(payer)).toBe(ownSendPayer('send-token'))
    expect(isOwnSend(payer)).toBe(true)
    const parties = { ...payer, sender: 7 }
    const place = placeOf(parties, deps(new Map([[7, held]])))
    expect(place).toMatchObject({ kind: 'tab', contents: held, root: OWN_SEND_ORIGIN })
    expect(await askingFor(place, parties, score)).toEqual({ asker: { kind: 'internal', label: 'Your wallet' } })
    const anchored = { ...payer, background: true as const }
    expect(placeOf(anchored, deps())).toEqual({ kind: 'anchored', principal: OWN_SEND_ORIGIN, payment: true })
  })

  it('is no own send when what follows the mark is on a site\'s origin, or the caller is not the payments', () => {
    expect(isOwnSend({ caller: PAYMENTS, onBehalfOf: `${SITE}#send-token`, internal: true })).toBe(false)
    expect(isOwnSend({ caller: SITE, onBehalfOf: ownSendPayer('send-token') })).toBe(false)
    expect(isOwnSend({ caller: PAYMENTS, onBehalfOf: ownSendPayer('send-token') })).toBe(false)
  })

  it('never names the wallet for a site\'s own page, whatever it calls itself', async () => {
    const parties = { caller: SITE, page: page({}, SITE) }
    const asking = await askingFor(placeOf(parties, deps()), parties, score)
    expect(asking.asker).toMatchObject({ kind: 'site', origin: SITE })
  })
})
