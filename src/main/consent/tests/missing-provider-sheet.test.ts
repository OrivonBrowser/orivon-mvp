import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useEngineSource } from '../../browsing/search-engines.js'
import { SHIPPED_WEB3, rowOf } from '../../browsing/tests/shipped-engines.js'
import type { CodeGrantCaller } from '../../../broker/use-contracts.js'
import type { QuestionResult, QuestionSpec } from '../../shell/question/question-spec.js'
import { normaliseSpec } from '../../shell/question/question-spec.js'
import { createMissingProviderSheet, lookupUrl, missingProviderQuestion } from '../missing-provider-sheet.js'
import type { MissingProviderDeps, SheetEntry, SheetRequest } from '../missing-provider-sheet.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'
import { claimIpfsAndSwarm, releaseSchemes } from '../../../protocols/tests/package-schemes.test-helpers.js'

// A `.eth` name is the browser's own while a name resolver of `.eth` is on the integration path, and Explore's address is served while the IPFS package's claim of `ipfs://` is in the address table.
beforeEach(() => { routeDomains('eth'); claimIpfsAndSwarm() })
afterEach(() => { routeNothing(); releaseSchemes() })

const ORIGIN = 'https://bisq.eth'
const BTC = 'BTC_NET_0_1'
const ETH = 'ETH_NET_0_1'
/** The engines the build says find a provider by its code. */
const FINDERS = [rowOf('explore')]
const TITLES: Record<string, string> = { [BTC]: 'Bitcoin network', [ETH]: 'Ethereum network' }
const caller = (stillOn: () => boolean = () => true): CodeGrantCaller => ({ window: () => undefined, stillOn, contents: () => ({ id: 'tab' }) })
const pressed = (response: number, option?: string): QuestionResult => ({ response, checkboxChecked: false, clicked: true, ...(option === undefined ? {} : { option }) })
const closed: QuestionResult = { response: 0, checkboxChecked: false }
const request = (extra: Partial<SheetRequest> = {}): SheetRequest => ({ code: BTC, title: 'Bitcoin network', origin: ORIGIN, isPrivate: false, ...extra })

function build (extra: Partial<MissingProviderDeps> = {}, answers: QuestionResult[] = [pressed(1, 'not-now')]) {
  const ask = vi.fn<MissingProviderDeps['ask']>(async () => answers.shift() ?? closed)
  const openTab = vi.fn<MissingProviderDeps['openTab']>()
  const sheet = createMissingProviderSheet({
    granted: () => [{ principal: ORIGIN, code: BTC }, { principal: ORIGIN, code: ETH }],
    hasProvider: () => false,
    titleOf: (code) => TITLES[code],
    ask,
    openTab,
    isPrivate: false,
    finders: () => FINDERS,
    ...extra
  })
  return { sheet, ask, openTab }
}
let stop: (() => void) | undefined
beforeEach(() => { stop = useEngineSource({ web2: () => [], web3: () => SHIPPED_WEB3 }) })
afterEach(() => { stop?.() })
const specOf = (ask: { mock: { calls: unknown[][] } }, call = 0): QuestionSpec => ask.mock.calls[call]?.[1] as QuestionSpec

describe('missingProviderQuestion', () => {
  it('names the site, the module and the code, and offers Explore beside a selected Not now', () => {
    const spec = missingProviderQuestion(request(), [], FINDERS)
    expect(spec).toMatchObject({
      kind: 'consent',
      origin: 'bisq.eth',
      title: 'bisq.eth needs Bitcoin network (BTC_NET_0_1). Your browser has none yet.',
      buttons: ['Cancel', 'Continue'],
      cancelId: 0,
      guarded: [1]
    })
    expect(spec.options).toEqual([
      { id: 'look', message: 'Look for one in Explore', detail: 'Opens Explore in a new tab, searching for BTC_NET_0_1.' },
      { id: 'not-now', message: 'Not now', selected: true }
    ])
  })

  it('survives the panel\'s cleaning with Not now the one selected', () => {
    const cleaned = normaliseSpec(missingProviderQuestion(request(), [], FINDERS))
    expect(cleaned.options?.map((option) => [option.id, option.selected === true])).toEqual([['look', false], ['not-now', true]])
  })

  it('says integrations cannot be added in a private window, with nothing to look for', () => {
    const spec = missingProviderQuestion(request({ isPrivate: true }), [])
    expect(spec).toMatchObject({ kind: 'notice', message: 'Integrations cannot be added in a private window.', buttons: ['OK'] })
    expect(spec).not.toHaveProperty('options')
  })

  it('keeps a private window\'s own entries, without Explore, under the same words', () => {
    const own: SheetEntry = { option: { id: 'own', message: 'Use the site\'s own' }, choose: () => {} }
    const spec = missingProviderQuestion(request({ isPrivate: true }), [own])
    expect(spec).toMatchObject({ kind: 'consent', message: 'Integrations cannot be added in a private window.' })
    expect(spec.options?.map((option) => option.id)).toEqual(['own', 'not-now'])
  })

  it('opens on an entry that asks to be selected, and leaves Not now unselected beside it', () => {
    const own: SheetEntry = { option: { id: 'own', message: 'Use the site\'s own' }, preselected: true, choose: () => {} }
    const other: SheetEntry = { option: { id: 'other', message: 'Add another' }, preselected: true, choose: () => {} }
    const spec = missingProviderQuestion(request(), [own, other])
    expect(spec.options?.map((option) => [option.id, option.selected === true])).toEqual([['own', true], ['other', false], ['look', false], ['not-now', false]])
    expect(normaliseSpec(spec).options?.map((option) => [option.id, option.selected === true])).toEqual([['own', true], ['other', false], ['look', false], ['not-now', false]])
  })

  it('is about a code alone when no site is named', () => {
    const spec = missingProviderQuestion(request({ origin: undefined }), [])
    expect(spec.title).toBe('Your browser has no provider for Bitcoin network (BTC_NET_0_1) yet.')
    expect(spec).not.toHaveProperty('origin')
  })
})

describe('lookupUrl', () => {
  it('searches the engine that finds providers for the code, wherever it stands in the person\'s order, at the address a tab loads', () => {
    expect(SHIPPED_WEB3[0]?.id).not.toBe(FINDERS[0])
    expect(lookupUrl(BTC, FINDERS)).toBe('https://explore.orivonstack.eth/#/search?q=BTC_NET_0_1')
  })

  it('searches the first Web3 engine open when the one that finds providers is off or none is known, and nothing while none is open', () => {
    expect(lookupUrl(BTC)).toBe('https://search.orivon.eth/?q=BTC_NET_0_1')
    stop?.()
    stop = useEngineSource({ web2: () => [], web3: () => SHIPPED_WEB3.filter((engine) => !FINDERS.includes(engine.id)) })
    expect(lookupUrl(BTC, FINDERS)).toBe('https://search.orivon.eth/?q=BTC_NET_0_1')
    stop()
    stop = useEngineSource({ web2: () => [], web3: () => [] })
    expect(lookupUrl(BTC)).toBeUndefined()
    expect(missingProviderQuestion(request(), [], FINDERS)).toMatchObject({ kind: 'notice', message: 'No Web3 search engine is on to look for one with.' })
  })
})

describe('afterAllow', () => {
  it('opens the engine that finds providers in a new tab for the code when Look for one is picked and Continue pressed', async () => {
    const { sheet, ask, openTab } = build({}, [pressed(1, 'look')])
    const asking = caller()
    await sheet.afterAllow(ORIGIN, [BTC], asking)
    expect(specOf(ask).title).toContain('Bitcoin network (BTC_NET_0_1)')
    expect(ask.mock.calls[0]?.[0]).toBe(asking)
    expect(openTab).toHaveBeenCalledExactlyOnceWith('https://explore.orivonstack.eth/#/search?q=BTC_NET_0_1', asking)
  })

  it('opens nothing for Not now, and goes on to the next code', async () => {
    const { sheet, ask, openTab } = build({}, [pressed(1, 'not-now'), pressed(1, 'not-now')])
    await sheet.afterAllow(ORIGIN, [BTC, ETH], caller())
    expect(ask).toHaveBeenCalledTimes(2)
    expect(specOf(ask, 1).title).toContain('Ethereum network (ETH_NET_0_1)')
    expect(openTab).not.toHaveBeenCalled()
  })

  it('stops at Cancel, and at a question closed with no answer', async () => {
    const cancelled = build({}, [pressed(0, 'look'), pressed(1, 'look')])
    await cancelled.sheet.afterAllow(ORIGIN, [BTC, ETH], caller())
    expect(cancelled.ask).toHaveBeenCalledTimes(1)
    expect(cancelled.openTab).not.toHaveBeenCalled()

    const dismissed = build({}, [closed, pressed(1, 'look')])
    await dismissed.sheet.afterAllow(ORIGIN, [BTC, ETH], caller())
    expect(dismissed.ask).toHaveBeenCalledTimes(1)
    expect(dismissed.openTab).not.toHaveBeenCalled()
  })

  it('asks nothing for a code something provides, a code the site does not hold and a code no module describes', async () => {
    const { sheet, ask } = build({
      granted: () => [{ principal: ORIGIN, code: BTC }, { principal: ORIGIN, code: 'XMR_0_1' }],
      hasProvider: (code) => code === BTC
    })
    await sheet.afterAllow(ORIGIN, [BTC, ETH, 'XMR_0_1'], caller())
    expect(ask).not.toHaveBeenCalled()
  })

  it('asks the router about the principal the grant was given to', async () => {
    const hasProvider = vi.fn(() => true)
    const { sheet } = build({ granted: () => [{ principal: 'https://canonical.example', code: BTC }], hasProvider })
    await sheet.afterAllow(ORIGIN, [BTC], caller())
    expect(hasProvider).toHaveBeenCalledWith(BTC, 'https://canonical.example')
  })

  it('shows no sheet once the tab is gone or its page has moved on', async () => {
    const gone = build()
    await gone.sheet.afterAllow(ORIGIN, [BTC], caller(() => false))
    expect(gone.ask).not.toHaveBeenCalled()

    const left = new AbortController()
    left.abort()
    const watched = build({ watch: () => ({ signal: left.signal, dispose: () => {} }) })
    await watched.sheet.afterAllow(ORIGIN, [BTC], caller())
    expect(watched.ask).not.toHaveBeenCalled()
  })

  it('stops asking the codes after one when the tab goes while the sheet is up', async () => {
    let alive = true
    const { sheet, ask } = build({}, [pressed(1, 'not-now'), pressed(1, 'not-now')])
    ask.mockImplementationOnce(async () => { alive = false; return pressed(1, 'not-now') })
    await sheet.afterAllow(ORIGIN, [BTC, ETH], caller(() => alive))
    expect(ask).toHaveBeenCalledTimes(1)
  })

  it('disposes its watch of the tab however it ends', async () => {
    const dispose = vi.fn()
    const { sheet } = build({ watch: () => ({ signal: new AbortController().signal, dispose }) })
    await sheet.afterAllow(ORIGIN, [BTC], caller())
    expect(dispose).toHaveBeenCalledOnce()
  })

  it('reports a failure instead of throwing it at the page\'s answer', async () => {
    const report = vi.fn()
    const { sheet, ask } = build({ report })
    ask.mockRejectedValueOnce(new Error('panel gone'))
    await expect(sheet.afterAllow(ORIGIN, [BTC], caller())).resolves.toBeUndefined()
    expect(report).toHaveBeenCalledWith('the missing-provider sheet failed', expect.any(Error))
  })

  it('in a private window asks a notice with no way to look anywhere', async () => {
    const { sheet, ask, openTab } = build({ isPrivate: true }, [pressed(0)])
    await sheet.afterAllow(ORIGIN, [BTC], caller())
    expect(specOf(ask)).toMatchObject({ kind: 'notice', message: 'Integrations cannot be added in a private window.' })
    expect(openTab).not.toHaveBeenCalled()
  })
})

describe('sources of entries', () => {
  const candidate = (id: string, choose = vi.fn()): SheetEntry => ({ option: { id, message: `Add ${id}`, tag: 'Score L4' }, choose })

  it('lists them above Explore in the order given, and runs the one picked', async () => {
    const monero = candidate('xmr')
    const own = candidate('own')
    const { sheet, ask, openTab } = build({ sources: [() => [own], async () => [monero]] }, [pressed(1, 'xmr')])
    await sheet.afterAllow(ORIGIN, [BTC], caller())
    expect(specOf(ask).options?.map((option) => option.id)).toEqual(['own', 'xmr', 'look', 'not-now'])
    expect(monero.choose).toHaveBeenCalledOnce()
    expect(own.choose).not.toHaveBeenCalled()
    expect(openTab).not.toHaveBeenCalled()
  })

  it('tells each source the code, the module and the site, and whether the window is private', async () => {
    const source = vi.fn(() => [])
    const { sheet } = build({ sources: [source], isPrivate: true }, [pressed(0)])
    await sheet.afterAllow(ORIGIN, [BTC], caller())
    expect(source).toHaveBeenCalledWith({ code: BTC, title: 'Bitcoin network', origin: ORIGIN, isPrivate: true })
  })

  it('leaves out a source that fails, and an entry that would stand in for Explore or Not now', async () => {
    const report = vi.fn()
    const impostor = candidate('not-now')
    const { sheet, ask } = build({ report, sources: [() => { throw new Error('catalogue down') }, () => [impostor, candidate('look'), candidate('xmr')]] })
    await sheet.afterAllow(ORIGIN, [BTC], caller())
    expect(specOf(ask).options?.map((option) => option.id)).toEqual(['xmr', 'look', 'not-now'])
    expect(specOf(ask).options?.find((option) => option.id === 'not-now')?.message).toBe('Not now')
    expect(report).toHaveBeenCalledWith('a source of the missing-provider sheet failed', expect.any(Error))
  })

  it('asks the sheet with only Explore and Not now when a source never settles', async () => {
    vi.useFakeTimers()
    try {
      const { sheet, ask } = build({ sources: [() => new Promise<readonly SheetEntry[]>(() => {})] })
      const done = sheet.afterAllow(ORIGIN, [BTC], caller())
      await vi.advanceTimersByTimeAsync(10_000)
      await done
      expect(specOf(ask).options?.map((option) => option.id)).toEqual(['look', 'not-now'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps room for Explore and Not now however many entries a source offers', async () => {
    const many = Array.from({ length: 20 }, (_, index) => candidate(`c${String(index)}`))
    const { sheet, ask } = build({ sources: [() => many] })
    await sheet.afterAllow(ORIGIN, [BTC], caller())
    const ids = normaliseSpec(specOf(ask)).options?.map((option) => option.id) ?? []
    expect(ids).toHaveLength(8)
    expect(ids.slice(-2)).toEqual(['look', 'not-now'])
  })
})

describe('open, as a Health card opens it', () => {
  it('asks the tab in front when no tab is named, and names no site', async () => {
    const { sheet, ask, openTab } = build({}, [pressed(1, 'look')])
    await sheet.open({ code: BTC })
    expect(ask.mock.calls[0]?.[0]).toBeUndefined()
    expect(specOf(ask).title).toBe('Your browser has no provider for Bitcoin network (BTC_NET_0_1) yet.')
    expect(openTab).toHaveBeenCalledWith('https://explore.orivonstack.eth/#/search?q=BTC_NET_0_1', undefined)
  })

  it('does nothing for a code no module describes', async () => {
    const { sheet, ask } = build()
    await sheet.open({ code: 'XMR_0_1' })
    expect(ask).not.toHaveBeenCalled()
  })
})
