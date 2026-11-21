import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ WebContentsView: vi.fn() }))

const { windowOpenHandler, processWindowBudget } = await import('../popups.js')

type Host = Parameters<typeof windowOpenHandler>[0]
type Details = Parameters<ReturnType<typeof windowOpenHandler>>[0]

const details = (url: string, features = ''): Details => ({
  url, frameName: '', features, disposition: 'foreground-tab', referrer: { url: '', policy: 'default' }
})

const OPENER = { url: 'https://news.example/story', partition: undefined }

function hostWith (withGate = true) {
  const openTab = vi.fn(() => undefined)
  const openExternal = vi.fn()
  const host: Host = {
    atCapacity: () => false,
    openTab,
    adoptPopup: vi.fn(),
    openBlobTab: vi.fn(() => undefined),
    openWindow: vi.fn(() => undefined),
    partitionFor: () => undefined,
    webPreferencesFor: () => ({}),
    isApp: () => false,
    ...(withGate ? { openExternal } : {})
  }
  return { host, openTab, openExternal }
}

describe('windowOpenHandler and an address another program handles', () => {
  it.each([
    ['mailto:someone@example.com', 'noopener,noreferrer'],
    ['magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567', ''],
    ['bitcoin:bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4?amount=1', 'noopener']
  ])('hands %s to the external-link question and opens no tab', (url, features) => {
    processWindowBudget.reset()
    const { host, openTab, openExternal } = hostWith()
    expect(windowOpenHandler(host, () => OPENER)(details(url, features)).action).toBe('deny')
    expect(openExternal).toHaveBeenCalledWith(url, false)
    expect(openTab).not.toHaveBeenCalled()
  })

  it('says whether a press of the person led to the open, which the open spends first, so the gate never reads it twice', () => {
    processWindowBudget.reset()
    const url = 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567'
    const { host, openExternal } = hostWith()
    const order: string[] = []
    openExternal.mockImplementation(() => { order.push('gate') })
    const pressed: Host = { ...host, personInput: () => true, spendInput: () => { order.push('spent') }, ownPageOnly: () => true }
    windowOpenHandler(pressed, () => OPENER)(details(url))
    expect(openExternal).toHaveBeenCalledWith(url, true)
    expect(order).toEqual(['spent', 'gate'])
    const unpressed: Host = { ...host, personInput: () => false, spendInput: () => { order.push('spent again') }, ownPageOnly: () => true }
    windowOpenHandler(unpressed, () => OPENER)(details(url))
    expect(openExternal).toHaveBeenLastCalledWith(url, false)
    expect(order).toEqual(['spent', 'gate', 'gate'])
  })

  it('never says a press led to the open when a frame of another site shares the page, or when the host cannot tell, though the press is spent all the same', () => {
    processWindowBudget.reset()
    const url = 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567'
    const { host, openExternal } = hostWith()
    const spent = vi.fn()
    for (const ownPageOnly of [() => false, undefined]) {
      openExternal.mockClear()
      spent.mockClear()
      const shared: Host = { ...host, personInput: () => true, spendInput: spent, ...(ownPageOnly === undefined ? {} : { ownPageOnly }) }
      windowOpenHandler(shared, () => OPENER)(details(url))
      expect(openExternal).toHaveBeenCalledWith(url, false)
      expect(spent).toHaveBeenCalledTimes(1)
    }
  })

  it('opens a web address as a tab and asks nothing', () => {
    processWindowBudget.reset()
    const { host, openTab, openExternal } = hostWith()
    windowOpenHandler(host, () => OPENER)(details('https://example.com/', 'noopener,noreferrer'))
    expect(openExternal).not.toHaveBeenCalled()
    expect(openTab).toHaveBeenCalledOnce()
  })

  it('still refuses without opening a tab when no gate is wired', () => {
    processWindowBudget.reset()
    const { host, openTab } = hostWith(false)
    expect(windowOpenHandler(host, () => OPENER)(details('mailto:someone@example.com')).action).toBe('deny')
    expect(openTab).not.toHaveBeenCalled()
  })
})
