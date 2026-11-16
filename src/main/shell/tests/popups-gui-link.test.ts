import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ WebContentsView: vi.fn() }))

const { windowOpenHandler, processWindowBudget, pageOpenedTabs } = await import('../popups.js')

type Host = Parameters<typeof windowOpenHandler>[0]
type Details = Parameters<ReturnType<typeof windowOpenHandler>>[0]

const details = (url: string, features = '', disposition: Details['disposition'] = 'foreground-tab'): Details => ({
  url, frameName: '', features, disposition, referrer: { url: '', policy: 'default' }
})

const OPENER = { url: 'https://news.example/story', partition: undefined }

function hostWith (withDoor = true, blocked = false) {
  const openTab = vi.fn(() => undefined)
  const openExternal = vi.fn()
  const openGuiLink = vi.fn()
  const popupBlocked = vi.fn(() => blocked)
  const spendInput = vi.fn()
  const host: Host = {
    atCapacity: () => false,
    openTab,
    adoptPopup: vi.fn(),
    openBlobTab: vi.fn(() => undefined),
    openWindow: vi.fn(() => undefined),
    partitionFor: () => undefined,
    webPreferencesFor: () => ({}),
    isApp: () => false,
    openExternal,
    popupBlocked,
    personInput: () => true,
    spendInput,
    ...(withDoor ? { openGuiLink } : {})
  }
  return { host, openTab, openExternal, openGuiLink, popupBlocked, spendInput }
}

describe('windowOpenHandler and an orvint link', () => {
  it.each([
    ['orvint://GUI/orivon.ipfs', 'noopener,noreferrer'],
    ['orvint://GUI/orivon.ipfs', ''],
    ['ORVINT://gui/orivon.ipfs/', 'popup,width=300'],
    ['orvint://settings', ''],
    ['orvint:GUI/orivon.ipfs', '']
  ])('hands %s to the door, whatever it says, and opens no tab or window of its own', (url, features) => {
    processWindowBudget.reset()
    pageOpenedTabs.reset()
    const { host, openTab, openExternal, openGuiLink } = hostWith()
    expect(windowOpenHandler(host, () => OPENER)(details(url, features)).action).toBe('deny')
    expect(openGuiLink).toHaveBeenCalledOnce()
    expect(openGuiLink).toHaveBeenCalledWith(url)
    expect(openTab).not.toHaveBeenCalled()
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('reads the press itself and leaves it to the door: the pop-up blocker neither counts nor spends it', () => {
    processWindowBudget.reset()
    pageOpenedTabs.reset()
    const { host, popupBlocked, spendInput, openGuiLink } = hostWith()
    windowOpenHandler(host, () => OPENER)(details('orvint://GUI/orivon.ipfs'))
    expect(openGuiLink).toHaveBeenCalledOnce()
    expect(popupBlocked).not.toHaveBeenCalled()
    expect(spendInput).not.toHaveBeenCalled()
  })

  it('still opens nothing, and no tab, when no door is wired', () => {
    processWindowBudget.reset()
    const { host, openTab, openExternal } = hostWith(false)
    expect(windowOpenHandler(host, () => OPENER)(details('orvint://GUI/orivon.ipfs')).action).toBe('deny')
    expect(openTab).not.toHaveBeenCalled()
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('does not take a link of a scheme that only starts with the same letters', () => {
    processWindowBudget.reset()
    pageOpenedTabs.reset()
    const { host, openGuiLink } = hostWith()
    windowOpenHandler(host, () => OPENER)(details('orvints://GUI/orivon.ipfs'))
    windowOpenHandler(host, () => OPENER)(details('https://orvint.example/'))
    expect(openGuiLink).not.toHaveBeenCalled()
  })
})
