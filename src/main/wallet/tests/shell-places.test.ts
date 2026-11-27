import { describe, expect, it, vi } from 'vitest'
import { PAYMENTS_PRINCIPAL } from '../../../broker/policy/principal.js'
import type { ServedParties } from '../../standards/standard-router.js'
import { placeOf } from '../asking-place.js'
import { ownSendPayer } from '../own-send-origin.js'
import { OWN_SEND_ORIGIN } from '../send-book.js'
import { shellPlaces } from '../shell-places.js'

const electron = vi.hoisted(() => ({ byId: new Map<number, unknown>() }))
vi.mock('electron', () => ({ webContents: { fromId: (id: number) => electron.byId.get(id) }, dialog: {}, ipcMain: {} }))

const SITE = 'https://shop.example'

interface FakeFrame { url: string, origin: string }
interface FakeContents { destroyed: boolean, mainFrame: FakeFrame, isDestroyed: () => boolean }

const contentsAt = (url: string, origin = new URL(url, 'null:').origin): FakeContents => {
  const made: FakeContents = { destroyed: false, mainFrame: { url, origin }, isDestroyed: () => made.destroyed }
  return made
}

const places = shellPlaces({ findTab: () => null }).places

describe('whether the tab that holds some contents is the one in front of its window', () => {
  const windowWith = (activeTabId: string | null) => ({ tabs: { getState: () => ({ activeTabId }) } })

  it('is yes for the active tab of its window and no for any other tab of it', () => {
    const contents = contentsAt('https://shop.example/')
    const found = (activeTabId: string | null) => shellPlaces({ findTab: () => ({ window: windowWith(activeTabId) as never, tabId: 'tab-2' }) }).places
    expect(found('tab-2').inFront?.(contents)).toBe(true)
    expect(found('tab-1').inFront?.(contents)).toBe(false)
    expect(found(null).inFront?.(contents)).toBe(false)
  })

  it('is yes for contents that are in no tab, which have no sheet that waits behind another', () => {
    expect(places.inFront?.(contentsAt('https://shop.example/'))).toBe(true)
  })
})

describe('the wallet page\'s tab, asked whether it is still where the own send was asked', () => {
  it('is true while the main frame shows the wallet page, whatever path of it', () => {
    for (const url of ['orivon://wallet', 'orivon://wallet/', 'orivon://wallet/activity', 'orivon://wallet/activity?tab=sends#top', 'ORIVON://Wallet/send']) {
      expect(places.stillOnContents(contentsAt(url, 'orivon://wallet'), OWN_SEND_ORIGIN), url).toBe(true)
    }
  })

  it('is false once the tab shows another page of the shell, another site or nothing', () => {
    for (const url of ['orivon://settings', 'orivon://walletx/', 'orivon://integrations/wallet', 'https://wallet.example/', 'https://shop.example/orivon://wallet', 'about:blank', '']) {
      expect(places.stillOnContents(contentsAt(url, 'orivon://wallet'), OWN_SEND_ORIGIN), url).toBe(false)
    }
  })

  it('is false for contents that are gone, and for a frame that cannot be read', () => {
    const gone = contentsAt('orivon://wallet/activity', 'orivon://wallet')
    gone.destroyed = true
    expect(places.stillOnContents(gone, OWN_SEND_ORIGIN)).toBe(false)
    const detached = { isDestroyed: () => false, get mainFrame (): never { throw new Error('the frame was detached') } }
    expect(() => places.stillOnContents(detached, OWN_SEND_ORIGIN)).not.toThrow()
    expect(places.stillOnContents(detached, OWN_SEND_ORIGIN)).toBe(false)
  })

  it('is asked the same for a payment whose payer carries a send\'s token: the wallet page is where it was asked', () => {
    const payer = ownSendPayer('send-token')
    expect(places.stillOnContents(contentsAt('orivon://wallet/activity', 'orivon://wallet'), payer)).toBe(true)
    expect(places.stillOnContents(contentsAt('orivon://settings', 'orivon://settings'), payer)).toBe(false)
    expect(places.stillOnContents(contentsAt('https://evil.example/', 'orivon://wallet'), payer)).toBe(false)
  })

  it('is not made true for a web page by the page saying its origin is the wallet\'s', () => {
    expect(places.stillOnContents(contentsAt('https://evil.example/', 'orivon://wallet'), OWN_SEND_ORIGIN)).toBe(false)
  })
})

describe('the same question for a site, as it was', () => {
  it('is true only while the top frame is on that site\'s origin', () => {
    expect(places.stillOnContents(contentsAt(`${SITE}/cart`), SITE)).toBe(true)
    expect(places.stillOnContents(contentsAt('https://other.example/'), SITE)).toBe(false)
    expect(places.stillOnContents(contentsAt('orivon://wallet/activity', 'orivon://wallet'), SITE)).toBe(false)
    const gone = contentsAt(`${SITE}/cart`)
    gone.destroyed = true
    expect(places.stillOnContents(gone, SITE)).toBe(false)
  })

  it('is not true for the wallet page when asked for another internal address as the key', () => {
    expect(places.stillOnContents(contentsAt('orivon://wallet/activity', 'orivon://wallet'), 'orivon://settings')).toBe(false)
  })
})

describe('the place of an own send, through the shell\'s own places', () => {
  const parties = (sender: number): ServedParties => ({ caller: PAYMENTS_PRINCIPAL, onBehalfOf: OWN_SEND_ORIGIN, internal: true, sender })

  it('is the wallet page\'s tab, and stays asked while that tab shows the wallet page and ends when it moves', () => {
    const page = contentsAt('orivon://wallet/activity', 'orivon://wallet')
    electron.byId.set(7, page)
    const place = placeOf(parties(7), places)
    expect(place.kind).toBe('tab')
    if (place.kind !== 'tab') return
    expect(place.stillOn()).toBe(true)
    page.mainFrame.url = 'https://shop.example/'
    page.mainFrame.origin = SITE
    expect(place.stillOn()).toBe(false)
    page.mainFrame.url = 'orivon://wallet/activity'
    page.mainFrame.origin = 'orivon://wallet'
    expect(place.stillOn()).toBe(true)
    page.destroyed = true
    expect(place.stillOn()).toBe(false)
  })
})

describe('the score a sheet names for the site that asks, through the shell\'s own windows', () => {
  const URL_OF_SITE = `${SITE}/cart`

  /** The slice of a trust `web3Score` reads: a page this browser observed at Level 2 and a provider rated, as `judged` says. */
  const trustOf = (shown: { level: number, judgedBy?: string, status?: string }): unknown => ({
    levelOverride: undefined,
    level: { level: 2 },
    displayedLevel: shown.level,
    displayedDelivery: 3,
    deliveryOverride: undefined,
    judgedShown: shown.judgedBy !== undefined,
    judged: shown.judgedBy === undefined ? { status: shown.status ?? 'no-score' } : { status: 'judged', provider: { name: shown.judgedBy, address: 'http://provider.test/score' } },
    homePending: false,
    mix: { providers: [], warnings: [], disagreeing: [], pendingFirst: false, unlock: shown.judgedBy !== undefined && shown.level === 4 },
    ddoc: { status: 'verified' },
    look: undefined,
    markPending: false,
    sourceCap: undefined,
    cappedBySource: false,
    server: undefined
  })

  const placesFor = (trust: unknown, url = URL_OF_SITE): ReturnType<typeof shellPlaces> => shellPlaces({
    findTab: () => ({ window: { tabs: { getState: () => ({ tabs: [{ id: 9, url }] }) }, siteTrustFor: async () => trust }, tabId: 9 }) as never
  })

  it('names the level the address bar shows and the provider that gave it, never the level this browser observed beside that provider', async () => {
    const score = await placesFor(trustOf({ level: 4, judgedBy: 'Fixture provider' })).siteScore({}, SITE)
    expect(score).toEqual({ level: 4, provider: 'Fixture provider' })
  })

  it('reads a site no provider judged as not rated, with no provider beside a level it did not give', async () => {
    expect(await placesFor(trustOf({ level: 2 })).siteScore({}, SITE)).toEqual({ level: null })
    expect(await placesFor(trustOf({ level: 2, status: 'off' })).siteScore({}, SITE)).toEqual({ level: null })
  })

  it('asks for the trust as the tab that asked shows its document, the way the address bar asks for the tab in front', async () => {
    const asked: Array<[string, number | undefined]> = []
    const places = shellPlaces({
      findTab: () => ({ window: { tabs: { getState: () => ({ tabs: [{ id: 9, url: URL_OF_SITE }] }) }, siteTrustFor: async (url: string, id?: number) => { asked.push([url, id]); return trustOf({ level: 4, judgedBy: 'Fixture provider' }) } }, tabId: 9 }) as never
    })
    await places.siteScore({ id: 31 }, SITE)
    expect(asked).toEqual([[URL_OF_SITE, 31]])
  })

  it('reads a score that is not known in time, or for another origin, as not rated', async () => {
    expect(await placesFor(null).siteScore({}, SITE)).toEqual({ level: null })
    expect(await placesFor(trustOf({ level: 4, judgedBy: 'Fixture provider' }), 'https://other.example/').siteScore({}, SITE)).toEqual({ level: null })
  })
})
