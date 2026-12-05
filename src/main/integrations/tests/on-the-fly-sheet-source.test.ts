import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMissingProviderSheet } from '../../consent/missing-provider-sheet.js'
import type { SheetRequest } from '../../consent/missing-provider-sheet.js'
import type { QuestionResult } from '../../shell/question/question-spec.js'
import type { OnTheFlyOffer } from '../on-the-fly.js'
import { onTheFlySheetSource, onTheFlySheetSourceFor } from '../on-the-fly-sheet-source.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'

// A `.eth` name is the browser's own while a name resolver of `.eth` is on the integration path.
beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

const ORIGIN = 'https://bisq.eth'
const request = (extra: Partial<SheetRequest> = {}): SheetRequest => ({ code: 'BTC_PRICE_0_1', title: 'Bitcoin price', origin: ORIGIN, isPrivate: false, ...extra })
const offer = (name: string, level: OnTheFlyOffer['level'] = 3): OnTheFlyOffer => ({ declarationId: name.toLowerCase(), declarationHash: 'a'.repeat(64), name, codes: ['BTC_PRICE_0_1'], level })

describe('the sheet entries for a site\'s own integration', () => {
  it('lists each offer, the first selected, with where it runs and the score of the site', async () => {
    const source = onTheFlySheetSource({ onTheFly: () => ({ offersFor: async () => [offer('Price feed'), offer('Other feed', null)], choose: () => true, startChosen: () => {} }) })
    const entries = await source(request())
    expect(entries.map((entry) => entry.option)).toEqual([
      { id: 'on-the-fly-0', message: 'Use the site\'s own Price feed', detail: 'runs only inside bisq.eth · Score L3', score: 3 },
      { id: 'on-the-fly-1', message: 'Use the site\'s own Other feed', detail: 'runs only inside bisq.eth · Not rated', score: null }
    ])
    expect(entries.map((entry) => entry.preselected)).toEqual([true, false])
  })

  it('draws no score when it is not known', async () => {
    const source = onTheFlySheetSource({ onTheFly: () => ({ offersFor: async () => [{ ...offer('Price feed'), level: undefined }], choose: () => true, startChosen: () => {} }) })
    const [entry] = await source(request())
    expect(entry?.option).toEqual({ id: 'on-the-fly-0', message: 'Use the site\'s own Price feed', detail: 'runs only inside bisq.eth' })
  })

  it('remembers the choice for the site that asked, when Continue runs it', async () => {
    const choose = vi.fn()
    const source = onTheFlySheetSource({ onTheFly: () => ({ offersFor: async () => [offer('Price feed')], choose, startChosen: () => {} }) })
    const [entry] = await source(request())
    await entry?.choose({ caller: undefined })
    expect(choose).toHaveBeenCalledWith(ORIGIN, offer('Price feed'), expect.any(Function))
  })

  it('tells the person, by name and with the store\'s reason, when the store did not keep the choice, and says nothing when it did', async () => {
    const refused = vi.fn()
    const kept = await onTheFlySheetSource({ onTheFly: () => ({ offersFor: async () => [offer('Price feed')], choose: () => true, startChosen: () => {} }), refused })(request())
    await kept[0]?.choose({ caller: undefined })
    expect(refused).not.toHaveBeenCalled()
    const lost = await onTheFlySheetSource({ onTheFly: () => ({ offersFor: async () => [offer('Price feed')], choose: (_origin, _offer, said) => { said?.('A forget is not finished.'); return false }, startChosen: () => {} }), refused })(request())
    await lost[0]?.choose({ caller: undefined })
    expect(refused).toHaveBeenCalledTimes(1)
    expect(refused).toHaveBeenCalledWith('Price feed', 'A forget is not finished.')
  })

  it('gives a reason of its own when the store refused without saying one', async () => {
    const refused = vi.fn()
    const lost = await onTheFlySheetSource({ onTheFly: () => ({ offersFor: async () => [offer('Price feed')], choose: () => false, startChosen: () => {} }), refused })(request())
    await lost[0]?.choose({ caller: undefined })
    expect(refused).toHaveBeenCalledWith('Price feed', 'Orivon could not keep this choice.')
  })

  it('puts the store\'s reason in the notice, whichever it is, and then says the integration will not run', async () => {
    const showNotice = vi.fn()
    const reasons = [
      'The file that keeps these choices cannot be changed safely, so this choice was not kept.',
      'The file that keeps these choices holds an entry for this site that this version of Orivon cannot read, so this choice was not kept.',
      'A Delete or Clear data of the choices for this site could not be finished, so this choice was not kept. Restart Orivon; if this stays, orivon://report names the file to move out of your profile folder.'
    ]
    for (const reason of reasons) {
      showNotice.mockClear()
      const source = onTheFlySheetSourceFor({ onTheFly: { offersFor: async () => [offer('Price feed')], choose: (_origin: string, _offer: OnTheFlyOffer, said?: (why: string) => void) => { said?.(reason); return false }, startChosen: () => {} } as never, showNotice })
      await (await source(request()))[0]?.choose({ caller: undefined })
      expect(showNotice).toHaveBeenCalledTimes(1)
      const { title, message } = showNotice.mock.calls[0]?.[0] as { title: string, message: string }
      expect(title).toBe('Price feed was not chosen')
      expect(message).toBe(`${reason} The site's own integration will not run.`)
    }
  })

  it('offers nothing for a code alone, before the service exists, or when the site offers nothing', async () => {
    const offersFor = vi.fn(async () => [])
    expect(await onTheFlySheetSource({ onTheFly: () => ({ offersFor, choose: () => true, startChosen: () => {} }) })(request({ origin: undefined }))).toEqual([])
    expect(offersFor).not.toHaveBeenCalled()
    expect(await onTheFlySheetSource({ onTheFly: () => undefined })(request())).toEqual([])
    expect(await onTheFlySheetSource({ onTheFly: () => ({ offersFor, choose: () => true, startChosen: () => {} }) })(request())).toEqual([])
  })

  it('asks the same in a private window: the entry is kept in memory only', async () => {
    const offersFor = vi.fn(async () => [offer('Price feed')])
    const entries = await onTheFlySheetSource({ onTheFly: () => ({ offersFor, choose: () => true, startChosen: () => {} }) })(request({ isPrivate: true }))
    expect(entries).toHaveLength(1)
    expect(offersFor).toHaveBeenCalledWith(ORIGIN, 'BTC_PRICE_0_1')
  })
})

describe('the host of the chosen integration', () => {
  const sheetOf = (service: { choose: () => boolean, startChosen: () => void }) => onTheFlySheetSource({ onTheFly: () => ({ offersFor: async () => [offer('Price feed')], ...service }), refused: () => {} })

  it('starts for the site and declaration chosen, when Continue runs the entry and the store kept the choice', async () => {
    const startChosen = vi.fn()
    const [entry] = await sheetOf({ choose: () => true, startChosen })(request())
    expect(startChosen).not.toHaveBeenCalled()
    await entry?.choose({ caller: undefined })
    expect(startChosen).toHaveBeenCalledTimes(1)
    expect(startChosen).toHaveBeenCalledWith(ORIGIN, 'price feed')
  })

  it('starts nothing when the store did not keep the choice: there is no choice to run', async () => {
    const startChosen = vi.fn()
    const [entry] = await sheetOf({ choose: () => false, startChosen })(request())
    await entry?.choose({ caller: undefined })
    expect(startChosen).not.toHaveBeenCalled()
  })

  it('starts nothing for Look for one in Explore, Not now or Cancel, and starts when the site\'s own node is chosen and Continue pressed', async () => {
    const answers = (option: string, response = 1): QuestionResult => ({ response, checkboxChecked: false, clicked: true, option })
    for (const [label, answer, starts] of [['Explore', answers('explore'), 0], ['Not now', answers('not-now'), 0], ['Cancel', answers('on-the-fly-0', 0), 0], ['the site\'s own node', answers('on-the-fly-0'), 1]] as const) {
      const startChosen = vi.fn()
      const sheet = createMissingProviderSheet({
        granted: () => [{ principal: ORIGIN, code: 'BTC_PRICE_0_1' }],
        hasProvider: () => false,
        titleOf: () => 'Bitcoin price',
        ask: async () => answer,
        openTab: () => {},
        isPrivate: false,
        sources: [sheetOf({ choose: () => true, startChosen })]
      })
      await sheet.afterAllow(ORIGIN, ['BTC_PRICE_0_1'], { window: () => undefined, stillOn: () => true, contents: () => ({ id: 'tab' }) })
      expect(startChosen, label).toHaveBeenCalledTimes(starts)
    }
  })
})
