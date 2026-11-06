import { describe, expect, it, vi } from 'vitest'
import type { SheetRequest } from '../../consent/missing-provider-sheet.js'
import type { OnTheFlyOffer } from '../on-the-fly.js'
import { onTheFlySheetSource, onTheFlySheetSourceFor } from '../on-the-fly-sheet-source.js'

const ORIGIN = 'https://bisq.eth'
const request = (extra: Partial<SheetRequest> = {}): SheetRequest => ({ code: 'BTC_PRICE_0_1', title: 'Bitcoin price', origin: ORIGIN, isPrivate: false, ...extra })
const offer = (name: string, level: OnTheFlyOffer['level'] = 3): OnTheFlyOffer => ({ declarationId: name.toLowerCase(), declarationHash: 'a'.repeat(64), name, codes: ['BTC_PRICE_0_1'], level })

describe('the sheet entries for a site\'s own integration', () => {
  it('lists each offer, the first selected, with where it runs and the score of the site', async () => {
    const source = onTheFlySheetSource({ onTheFly: () => ({ offersFor: async () => [offer('Price feed'), offer('Other feed', null)], choose: () => true }) })
    const entries = await source(request())
    expect(entries.map((entry) => entry.option)).toEqual([
      { id: 'on-the-fly-0', message: 'Use the site\'s own Price feed', detail: 'runs only inside https://bisq.eth · Score L3', score: 3 },
      { id: 'on-the-fly-1', message: 'Use the site\'s own Other feed', detail: 'runs only inside https://bisq.eth · Not rated', score: null }
    ])
    expect(entries.map((entry) => entry.preselected)).toEqual([true, false])
  })

  it('draws no score when it is not known', async () => {
    const source = onTheFlySheetSource({ onTheFly: () => ({ offersFor: async () => [{ ...offer('Price feed'), level: undefined }], choose: () => true }) })
    const [entry] = await source(request())
    expect(entry?.option).toEqual({ id: 'on-the-fly-0', message: 'Use the site\'s own Price feed', detail: 'runs only inside https://bisq.eth' })
  })

  it('remembers the choice for the site that asked, when Continue runs it', async () => {
    const choose = vi.fn()
    const source = onTheFlySheetSource({ onTheFly: () => ({ offersFor: async () => [offer('Price feed')], choose }) })
    const [entry] = await source(request())
    await entry?.choose({ caller: undefined })
    expect(choose).toHaveBeenCalledWith(ORIGIN, offer('Price feed'))
  })

  it('tells the person, by name, when the store did not keep the choice, and says nothing when it did', async () => {
    const refused = vi.fn()
    const kept = await onTheFlySheetSource({ onTheFly: () => ({ offersFor: async () => [offer('Price feed')], choose: () => true }), refused })(request())
    await kept[0]?.choose({ caller: undefined })
    expect(refused).not.toHaveBeenCalled()
    const lost = await onTheFlySheetSource({ onTheFly: () => ({ offersFor: async () => [offer('Price feed')], choose: () => false }), refused })(request())
    await lost[0]?.choose({ caller: undefined })
    expect(refused).toHaveBeenCalledTimes(1)
    expect(refused).toHaveBeenCalledWith('Price feed')
  })

  it('words the notice for both causes of a choice not kept: a file left as it is, and an entry for the site that this version cannot read', async () => {
    const showNotice = vi.fn()
    const source = onTheFlySheetSourceFor({ onTheFly: { offersFor: async () => [offer('Price feed')], choose: () => false } as never, showNotice })
    await (await source(request()))[0]?.choose({ caller: undefined })
    expect(showNotice).toHaveBeenCalledTimes(1)
    const { title, message } = showNotice.mock.calls[0]?.[0] as { title: string, message: string }
    expect(title).toBe('Price feed was not chosen')
    expect(message).toContain('cannot be changed safely')
    expect(message).toContain('holds an entry for this site that this version of Orivon cannot read')
    expect(message).not.toContain('cannot be written')
  })

  it('offers nothing for a code alone, before the service exists, or when the site offers nothing', async () => {
    const offersFor = vi.fn(async () => [])
    expect(await onTheFlySheetSource({ onTheFly: () => ({ offersFor, choose: () => true }) })(request({ origin: undefined }))).toEqual([])
    expect(offersFor).not.toHaveBeenCalled()
    expect(await onTheFlySheetSource({ onTheFly: () => undefined })(request())).toEqual([])
    expect(await onTheFlySheetSource({ onTheFly: () => ({ offersFor, choose: () => true }) })(request())).toEqual([])
  })

  it('asks the same in a private window: the entry is kept in memory only', async () => {
    const offersFor = vi.fn(async () => [offer('Price feed')])
    const entries = await onTheFlySheetSource({ onTheFly: () => ({ offersFor, choose: () => true }) })(request({ isPrivate: true }))
    expect(entries).toHaveLength(1)
    expect(offersFor).toHaveBeenCalledWith(ORIGIN, 'BTC_PRICE_0_1')
  })
})
