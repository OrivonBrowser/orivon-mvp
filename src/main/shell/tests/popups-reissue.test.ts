import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'

const loadForPage = vi.hoisted(() => vi.fn())
vi.mock('../page-started-load.js', async (importOriginal) => ({ ...await importOriginal<typeof import('../page-started-load.js')>(), loadForPage }))
vi.mock('electron', () => ({ WebContentsView: class { webContents: unknown; constructor (options: { webContents?: unknown }) { this.webContents = options.webContents } } }))

const { pageOpenedTabs, windowOpenHandler, processWindowBudget } = await import('../popups.js')
const { starterOf } = await import('../page-started-load.js')

type Host = Parameters<typeof windowOpenHandler>[0]
type Details = Parameters<ReturnType<typeof windowOpenHandler>>[0]

const SITE = { url: 'https://news.example/story', partition: undefined }
const APP_PARTITION = 'persist:app'

function details (url: string, more: { [K in keyof Details]?: Details[K] | undefined } = {}): Details {
  return { url, frameName: '', features: '', disposition: 'foreground-tab', referrer: { url: '', policy: 'default' }, ...more } as Details
}

const body = (...types: Array<'rawData' | 'file'>): Details['postBody'] => ({
  contentType: 'multipart/form-data', boundary: 'x',
  data: types.map((type) => type === 'file' ? { type, filePath: '/home/p/report.pdf', offset: 0, length: -1, modificationTime: 0 } : { type, bytes: Buffer.from('a=1') })
}) as Details['postBody']

function setup (partitionFor: Host['partitionFor'] = () => undefined) {
  processWindowBudget.reset()
  pageOpenedTabs.reset()
  const openTab = vi.fn<Host['openTab']>(() => new EventEmitter() as never)
  const host: Host = {
    atCapacity: () => false, openTab, adoptPopup: vi.fn(), adoptWindow: vi.fn(), openBlobTab: vi.fn(() => undefined),
    openWindow: vi.fn(() => undefined), partitionFor, webPreferencesFor: () => ({}), isApp: () => false
  }
  return { host, openTab }
}

describe('an open with noopener that stays in the opener\'s session', () => {
  it.each(['noopener', 'noreferrer', 'width=300,noopener'])('is left for Chromium to load, as the page\'s own navigation: %s', (features) => {
    const { host, openTab } = setup()
    const answer = windowOpenHandler(host, () => SITE)(details('https://other.example/', { features }))
    expect(answer.action).toBe('allow')
    expect(openTab).not.toHaveBeenCalled()
  })

  it('gets a window of its own when it asked for one', () => {
    const { host } = setup()
    const answer = windowOpenHandler(host, () => SITE)(details('https://other.example/', { features: 'noopener,width=300', disposition: 'new-window' }))
    if (answer.action !== 'allow') throw new Error('not adopted')
    answer.createWindow?.({ webContents: new EventEmitter() } as never)
    expect(host.adoptWindow).toHaveBeenCalledOnce()
    expect(host.adoptPopup).not.toHaveBeenCalled()
  })
})

describe('an open the browser makes in place of the page', () => {
  it('is marked as the load of the page that asked for it', () => {
    loadForPage.mockReset()
    const { host, openTab } = setup(() => APP_PARTITION)
    windowOpenHandler(host, () => SITE)(details('https://app.example/x'))
    expect(loadForPage).toHaveBeenCalledExactlyOnceWith(openTab.mock.results[0]?.value, SITE.url, 'https://app.example/x')
  })

  it('is not marked when Chromium makes it, and the tab knows the page that began its first load', () => {
    loadForPage.mockReset()
    const { host } = setup()
    const answer = windowOpenHandler(host, () => SITE)(details('https://other.example/', { features: 'noopener' }))
    if (answer.action !== 'allow') throw new Error('not adopted')
    const guest = new EventEmitter() as never
    answer.createWindow?.({ webContents: guest } as never)
    expect(loadForPage).not.toHaveBeenCalled()
    expect(starterOf(guest)).toBe(SITE.url)
  })
})

describe('a form body the browser sends again itself', () => {
  const elsewhere = setup

  it('carries what the page sent', () => {
    const { host, openTab } = elsewhere(() => APP_PARTITION)
    windowOpenHandler(host, () => SITE)(details('https://app.example/x', { postBody: body('rawData') }))
    expect(openTab.mock.calls[0]?.[2]?.postData).toHaveLength(1)
  })

  it.each([[body('file')], [body('rawData', 'file', 'rawData')]])('is left out whole when an entry names a file on this computer', (postBody) => {
    const { host, openTab } = elsewhere(() => APP_PARTITION)
    windowOpenHandler(host, () => SITE)(details('https://app.example/x', { postBody }))
    expect(openTab).toHaveBeenCalledWith('https://app.example/x', true, undefined)
  })

  it('is left to Chromium, files and all, when the open stays in the opener\'s session', () => {
    const { host, openTab } = setup()
    const answer = windowOpenHandler(host, () => SITE)(details('https://news.example/upload', { postBody: body('rawData', 'file') }))
    expect(answer.action).toBe('allow')
    expect(openTab).not.toHaveBeenCalled()
  })
})

describe('the cookies of an open the browser makes for a page', () => {
  it('marks the tab it loads itself as the page\'s', () => {
    loadForPage.mockClear()
    const { host, openTab } = setup(() => APP_PARTITION)
    windowOpenHandler(host, () => SITE)(details('https://app.example/x'))
    expect(loadForPage).toHaveBeenCalledExactlyOnceWith(openTab.mock.results[0]?.value, SITE.url, 'https://app.example/x')
  })

  it('notes the page as the starter of a popup Chromium loads', () => {
    const { host } = setup()
    const answer = windowOpenHandler(host, () => SITE)(details('https://other.example/', { features: 'noopener' }))
    if (answer.action !== 'allow') throw new Error('not adopted')
    const view = answer.createWindow?.({ webContents: { once: () => {} } } as never)
    expect(starterOf(view as never)).toBe(SITE.url)
  })
})
