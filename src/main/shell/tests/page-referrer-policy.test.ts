import { beforeEach, describe, expect, it, vi } from 'vitest'

const onResponseStarted = vi.fn()
const onSendHeaders = vi.fn()
const served = vi.fn((_origin: string): boolean => false)
vi.mock('electron', () => ({}))
vi.mock('../../sessions/web-request-owner.js', () => ({ webRequestOwnerFor: () => ({ onResponseStarted, onSendHeaders }) }))
vi.mock('../../sessions/website-sessions.js', () => ({ forEachWebsiteSession: (install: (target: object) => void) => { install({}) } }))
vi.mock('../../../loader/electron/serve.js', () => ({ isOriginServedFromCacheSync: served }))

const { noteCommittedReferrer, noteDocumentRequest, noteDocumentResponse, referrerOfShownDocument, referrerPolicyHeaderOf, takeReferrerOfRequest, installReferrerPolicyWatch } = await import('../page-referrer-policy.js')

const tab = (): never => ({} as never)

beforeEach(() => { served.mockReset().mockReturnValue(false) })

describe('referrerPolicyHeaderOf', () => {
  it('is the header the document was served with, found in any casing and joined when repeated', () => {
    const wc = tab()
    noteDocumentResponse(wc, 'https://a.example/one', { 'Referrer-Policy': ['no-referrer'] })
    noteDocumentResponse(wc, 'https://a.example/two', { 'referrer-policy': ['origin', 'same-origin'] })
    expect(referrerPolicyHeaderOf(wc, 'https://a.example/one')).toBe('no-referrer')
    expect(referrerPolicyHeaderOf(wc, 'https://a.example/two')).toBe('origin,same-origin')
  })

  it('is empty for a response that had none, which is different from a response never seen', () => {
    const wc = tab()
    noteDocumentResponse(wc, 'https://a.example/', { 'content-type': ['text/html'] })
    noteDocumentResponse(wc, 'https://b.example/', undefined)
    expect(referrerPolicyHeaderOf(wc, 'https://a.example/')).toBe('')
    expect(referrerPolicyHeaderOf(wc, 'https://b.example/')).toBe('')
    expect(referrerPolicyHeaderOf(wc, 'https://c.example/')).toBeUndefined()
  })

  it('keys a document without its fragment, and keeps each tab apart', () => {
    const first = tab()
    const second = tab()
    noteDocumentResponse(first, 'https://a.example/page', { 'referrer-policy': ['origin'] })
    expect(referrerPolicyHeaderOf(first, 'https://a.example/page#section')).toBe('origin')
    expect(referrerPolicyHeaderOf(second, 'https://a.example/page')).toBeUndefined()
  })

  it('takes the latest response for an address loaded twice', () => {
    const wc = tab()
    noteDocumentResponse(wc, 'https://a.example/', { 'referrer-policy': ['origin'] })
    noteDocumentResponse(wc, 'https://a.example/', {})
    expect(referrerPolicyHeaderOf(wc, 'https://a.example/')).toBe('')
  })

  it('forgets the oldest documents of a tab past a bound, not the recent ones', () => {
    const wc = tab()
    for (let index = 0; index < 40; index++) noteDocumentResponse(wc, `https://a.example/${String(index)}`, { 'referrer-policy': ['origin'] })
    expect(referrerPolicyHeaderOf(wc, 'https://a.example/0')).toBeUndefined()
    expect(referrerPolicyHeaderOf(wc, 'https://a.example/39')).toBe('origin')
  })

  it('is empty for a document Orivon answers itself, since that response carries none, and unknown for any other unseen one', () => {
    served.mockImplementation((origin) => origin === 'https://installed.eth')
    expect(referrerPolicyHeaderOf(tab(), 'https://installed.eth/page')).toBe('')
    expect(referrerPolicyHeaderOf(tab(), 'https://other.eth/page')).toBeUndefined()
    expect(referrerPolicyHeaderOf(tab(), 'not an address')).toBeUndefined()
  })
})

describe('installReferrerPolicyWatch', () => {
  it('watches the main-frame responses of every website session and records them under their tab', () => {
    onResponseStarted.mockClear()
    installReferrerPolicyWatch.install({} as never, {} as never, {} as never, {} as never)
    expect(onResponseStarted).toHaveBeenCalledTimes(1)
    const [filter, matches, run] = onResponseStarted.mock.calls[0] as [{ urls: string[], types: string[] }, (url: string) => boolean, (details: unknown) => void]
    expect(filter.types).toEqual(['mainFrame'])
    expect(matches('https://a.example/')).toBe(true)
    expect(matches('orivon-shell://x/')).toBe(false)

    const wc = tab()
    run({ resourceType: 'mainFrame', url: 'https://a.example/', webContents: wc, responseHeaders: { 'referrer-policy': ['same-origin'] } })
    expect(referrerPolicyHeaderOf(wc, 'https://a.example/')).toBe('same-origin')
  })

  it('records nothing for a subframe, or a request no tab made', () => {
    onResponseStarted.mockClear()
    installReferrerPolicyWatch.install({} as never, {} as never, {} as never, {} as never)
    const run = onResponseStarted.mock.calls[0]?.[2] as (details: unknown) => void
    const wc = tab()
    run({ resourceType: 'subFrame', url: 'https://a.example/frame', webContents: wc, responseHeaders: {} })
    run({ resourceType: 'mainFrame', url: 'https://a.example/background', webContents: undefined, responseHeaders: {} })
    expect(referrerPolicyHeaderOf(wc, 'https://a.example/frame')).toBeUndefined()
  })
})

describe('takeReferrerOfRequest', () => {
  it('is the referrer the request for the document carried, found in any casing', () => {
    const wc = tab()
    noteDocumentRequest(wc, 'https://b.example/landing', { Referer: 'https://a.example/' })
    noteDocumentRequest(wc, 'https://c.example/landing', { referer: 'https://a.example/page?q=1' })
    expect(takeReferrerOfRequest(wc, 'https://b.example/landing')).toEqual({ url: 'https://a.example/', policy: 'default' })
    expect(takeReferrerOfRequest(wc, 'https://c.example/landing')).toEqual({ url: 'https://a.example/page?q=1', policy: 'unsafe-url' })
  })

  it('is nothing for a request that sent none, which also replaces the record of an earlier load of the same address', () => {
    const wc = tab()
    noteDocumentRequest(wc, 'https://b.example/', { Referer: 'https://a.example/' })
    noteDocumentRequest(wc, 'https://b.example/', { Accept: '*/*' })
    expect(takeReferrerOfRequest(wc, 'https://b.example/')).toBeUndefined()
    noteDocumentRequest(wc, 'https://c.example/', undefined)
    expect(takeReferrerOfRequest(wc, 'https://c.example/')).toBeUndefined()
  })

  it('is nothing for a document whose request was not seen, and for another tab\'s', () => {
    const first = tab()
    noteDocumentRequest(first, 'https://b.example/', { Referer: 'https://a.example/' })
    expect(takeReferrerOfRequest(first, 'https://other.example/')).toBeUndefined()
    expect(takeReferrerOfRequest(tab(), 'https://b.example/')).toBeUndefined()
  })

  it('is given once: a later commit of the same address that sent no request is not given it', () => {
    const wc = tab()
    noteDocumentRequest(wc, 'https://b.example/page', { Referer: 'https://a.example/' })
    expect(takeReferrerOfRequest(wc, 'https://b.example/page#top')).toEqual({ url: 'https://a.example/', policy: 'default' })
    expect(takeReferrerOfRequest(wc, 'https://b.example/page')).toBeUndefined()
  })

  it('is nothing for a referrer that is no web address, and keeps the record of the policy apart', () => {
    const wc = tab()
    noteDocumentRequest(wc, 'https://b.example/', { Referer: 'orivon-shell://renderer/page' })
    noteDocumentResponse(wc, 'https://b.example/', { 'referrer-policy': ['origin'] })
    expect(takeReferrerOfRequest(wc, 'https://b.example/')).toBeUndefined()
    expect(referrerPolicyHeaderOf(wc, 'https://b.example/')).toBe('origin')
  })

  it('forgets the oldest requests of a tab past a bound, not the recent ones', () => {
    const wc = tab()
    for (let index = 0; index < 40; index++) noteDocumentRequest(wc, `https://b.example/${String(index)}`, { Referer: 'https://a.example/' })
    expect(takeReferrerOfRequest(wc, 'https://b.example/0')).toBeUndefined()
    expect(takeReferrerOfRequest(wc, 'https://b.example/39')).toEqual({ url: 'https://a.example/', policy: 'default' })
  })
})

describe('noteCommittedReferrer and referrerOfShownDocument', () => {
  it('keeps the referrer a committed document was loaded with, for loading that address again', () => {
    const wc = tab()
    noteDocumentRequest(wc, 'https://b.example/page', { Referer: 'https://a.example/' })
    expect(noteCommittedReferrer(wc, 'https://b.example/page')).toEqual({ url: 'https://a.example/', policy: 'default' })
    expect(referrerOfShownDocument(wc, 'https://b.example/page')).toEqual({ url: 'https://a.example/', policy: 'default' })
    expect(referrerOfShownDocument(wc, 'https://b.example/page#section')).toEqual({ url: 'https://a.example/', policy: 'default' })
  })

  it('has none for another address, nor for another tab\'s document', () => {
    const wc = tab()
    noteDocumentRequest(wc, 'https://b.example/page', { Referer: 'https://a.example/' })
    noteCommittedReferrer(wc, 'https://b.example/page')
    expect(referrerOfShownDocument(wc, 'https://b.example/other')).toBeUndefined()
    expect(referrerOfShownDocument(tab(), 'https://b.example/page')).toBeUndefined()
  })

  it('has none for a document whose request sent none, and the next commit replaces the last document\'s', () => {
    const wc = tab()
    noteDocumentRequest(wc, 'https://b.example/one', { Referer: 'https://a.example/' })
    noteCommittedReferrer(wc, 'https://b.example/one')
    expect(noteCommittedReferrer(wc, 'https://b.example/two')).toBeUndefined()
    expect(referrerOfShownDocument(wc, 'https://b.example/one')).toBeUndefined()
    expect(referrerOfShownDocument(wc, 'https://b.example/two')).toBeUndefined()
  })

  it('takes the request\'s record once: a later commit of the same address that sent no request does not find it', () => {
    const wc = tab()
    noteDocumentRequest(wc, 'https://b.example/page', { Referer: 'https://a.example/' })
    noteCommittedReferrer(wc, 'https://b.example/page')
    expect(noteCommittedReferrer(wc, 'https://b.example/page')).toBeUndefined()
    expect(referrerOfShownDocument(wc, 'https://b.example/page')).toBeUndefined()
  })
})

describe('installReferrerPolicyWatch, the requests', () => {
  it('watches the main-frame requests of every website session and records the Referer under their tab', () => {
    onSendHeaders.mockClear()
    installReferrerPolicyWatch.install({} as never, {} as never, {} as never, {} as never)
    expect(onSendHeaders).toHaveBeenCalledTimes(1)
    const [filter, matches, run] = onSendHeaders.mock.calls[0] as [{ urls: string[], types: string[] }, (url: string) => boolean, (details: unknown) => void]
    expect(filter.types).toEqual(['mainFrame'])
    expect(matches('https://a.example/')).toBe(true)
    expect(matches('orivon-shell://x/')).toBe(false)

    const wc = tab()
    run({ resourceType: 'mainFrame', url: 'https://b.example/', webContents: wc, requestHeaders: { Referer: 'https://a.example/' } })
    expect(takeReferrerOfRequest(wc, 'https://b.example/')).toEqual({ url: 'https://a.example/', policy: 'default' })
  })

  it('records nothing for a subframe, or a request no tab made', () => {
    onSendHeaders.mockClear()
    installReferrerPolicyWatch.install({} as never, {} as never, {} as never, {} as never)
    const run = (onSendHeaders.mock.calls[0] as [unknown, unknown, (details: unknown) => void])[2]
    const wc = tab()
    run({ resourceType: 'subFrame', url: 'https://b.example/', webContents: wc, requestHeaders: { Referer: 'https://a.example/' } })
    run({ resourceType: 'mainFrame', url: 'https://b.example/', requestHeaders: { Referer: 'https://a.example/' } })
    expect(takeReferrerOfRequest(wc, 'https://b.example/')).toBeUndefined()
  })
})
