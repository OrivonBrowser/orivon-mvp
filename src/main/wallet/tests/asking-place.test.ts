import { describe, expect, it } from 'vitest'
import type { Principal } from '../../../broker/policy/principal.js'
import type { ServedParties } from '../../standards/standard-router.js'
import { askingFor, originOf, placeOf, rootOf } from '../asking-place.js'
import type { PlaceDeps } from '../asking-place.js'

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
