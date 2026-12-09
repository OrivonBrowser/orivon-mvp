import { afterEach, describe, expect, it, vi } from 'vitest'
import { OFFER_NOT_READY } from '../../../integrations/host-offer-wire.js'
import type { Imported } from '../../../integrations/host-offer-wire.js'
import type { HostOffer, OfferMaker } from '../host-offer.js'
import { clearHostOffers, hostOfferOf, lendHostOffer } from '../host-offer-hook.js'

const PRINCIPAL = 'integration:fixture'

afterEach(() => { clearHostOffers() })

/** An offer of `files` (each `path` with its size) and `values`, which keeps what it was told it imported. */
function offerOf (files: Record<string, number>, values: Record<string, string> = {}): { make: OfferMaker, told: Imported[] } {
  const told: Imported[] = []
  const offer: HostOffer = {
    offered: { files: Object.entries(files).map(([path, size]) => ({ path, size })), values },
    read: async (path) => path in files ? new Response(new Uint8Array(files[path] ?? 0)).body ?? undefined : undefined,
    imported: async (said) => { told.push(said) }
  }
  return { make: async () => offer, told }
}

describe('a host lent several offers', () => {
  it('is offered the one maker as it is, and none for a principal nothing was lent to', () => {
    const one = offerOf({ a: 1 })
    lendHostOffer(PRINCIPAL, one.make)
    expect(hostOfferOf(PRINCIPAL)).toBe(one.make)
    expect(hostOfferOf('integration:other')).toBeUndefined()
  })

  it('is offered every offer\'s files and texts together, and each offer hears only the files it listed', async () => {
    const first = offerOf({ 'a/one': 1 }, { x: 'sealed-x' })
    const second = offerOf({ 'b/two': 2 }, { y: 'sealed-y' })
    lendHostOffer(PRINCIPAL, first.make)
    lendHostOffer(PRINCIPAL, second.make)
    const offer = await hostOfferOf(PRINCIPAL)!() as HostOffer
    expect(offer.offered).toEqual({ files: [{ path: 'a/one', size: 1 }, { path: 'b/two', size: 2 }], values: { x: 'sealed-x', y: 'sealed-y' } })
    await offer.imported({ ok: true, files: [{ path: 'a/one', size: 1 }, { path: 'b/two', size: 2 }] })
    expect(first.told).toEqual([{ ok: true, files: [{ path: 'a/one', size: 1 }] }])
    expect(second.told).toEqual([{ ok: true, files: [{ path: 'b/two', size: 2 }] }])
  })

  it('tells every offer the page did not import when it did not', async () => {
    const first = offerOf({ one: 1 })
    const second = offerOf({ two: 2 })
    lendHostOffer(PRINCIPAL, first.make)
    lendHostOffer(PRINCIPAL, second.make)
    await ((await hostOfferOf(PRINCIPAL)!()) as HostOffer).imported({ ok: false })
    expect(first.told).toEqual([{ ok: false }])
    expect(second.told).toEqual([{ ok: false }])
  })

  it('still tells the second offer when the first refuses the word, and then refuses it too', async () => {
    const second = offerOf({ two: 2 })
    const refusing: OfferMaker = async () => ({ offered: { files: [{ path: 'one', size: 1 }], values: {} }, read: async () => undefined, imported: async () => { throw new Error('refused') } })
    lendHostOffer(PRINCIPAL, refusing)
    lendHostOffer(PRINCIPAL, second.make)
    const offer = await hostOfferOf(PRINCIPAL)!() as HostOffer
    await expect(offer.imported({ ok: true, files: [{ path: 'one', size: 1 }, { path: 'two', size: 2 }] })).rejects.toThrow('refused')
    expect(second.told).toHaveLength(1)
  })

  it('reads a file from the offer that listed it', async () => {
    const read = vi.fn(async () => undefined)
    const first: OfferMaker = async () => ({ offered: { files: [{ path: 'one', size: 1 }], values: {} }, read, imported: async () => undefined })
    const second = offerOf({ two: 2 })
    lendHostOffer(PRINCIPAL, first)
    lendHostOffer(PRINCIPAL, second.make)
    const offer = await hostOfferOf(PRINCIPAL)!() as HostOffer
    await offer.read('one')
    expect(read).toHaveBeenCalledWith('one')
    expect(await offer.read('nowhere')).toBeUndefined()
  })

  it('is not ready while any is not, failed while any failed, and nothing once none has an offer', async () => {
    const some = offerOf({ one: 1 })
    lendHostOffer(PRINCIPAL, some.make)
    lendHostOffer(PRINCIPAL, async () => OFFER_NOT_READY)
    expect(await hostOfferOf(PRINCIPAL)!()).toBe(OFFER_NOT_READY)
    lendHostOffer(PRINCIPAL, async () => ({ failed: 'key-locked' }))
    expect(await hostOfferOf(PRINCIPAL)!()).toEqual({ failed: 'key-locked' })
    clearHostOffers()
    lendHostOffer(PRINCIPAL, async () => undefined)
    lendHostOffer(PRINCIPAL, async () => undefined)
    expect(await hostOfferOf(PRINCIPAL)!()).toBeUndefined()
  })

  it('fails the host when two offers list one path or one name: the page could not tell whose it is', async () => {
    lendHostOffer(PRINCIPAL, offerOf({ same: 1 }).make)
    lendHostOffer(PRINCIPAL, offerOf({ same: 2 }).make)
    expect(await hostOfferOf(PRINCIPAL)!()).toEqual({ failed: 'duplicate-offer' })
    clearHostOffers()
    lendHostOffer(PRINCIPAL, offerOf({ one: 1 }, { name: 'a' }).make)
    lendHostOffer(PRINCIPAL, offerOf({ two: 2 }, { name: 'b' }).make)
    expect(await hostOfferOf(PRINCIPAL)!()).toEqual({ failed: 'duplicate-offer' })
  })

  it('fails the host, in a closed code, when a maker itself throws', async () => {
    lendHostOffer(PRINCIPAL, offerOf({ one: 1 }).make)
    lendHostOffer(PRINCIPAL, async () => { throw new Error('boom') })
    expect(await hostOfferOf(PRINCIPAL)!()).toEqual({ failed: 'offer-error' })
  })
})
