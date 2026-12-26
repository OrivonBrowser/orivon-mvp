import { describe, expect, it, vi } from 'vitest'
import { originFromUrl } from '../../../broker/policy/origin.js'
import { createGuiLinks } from '../../sessions/gui-links.js'
import { ownPageOnly, type FramedPage } from '../own-page-only.js'

vi.mock('electron', () => ({ WebContentsView: vi.fn() }))

const { windowOpenHandler, processWindowBudget, pageOpenedTabs } = await import('../popups.js')

type Host = Parameters<typeof windowOpenHandler>[0]
type Details = Parameters<ReturnType<typeof windowOpenHandler>>[0]

const details = (url: string, features = '', disposition: Details['disposition'] = 'foreground-tab'): Details => ({
  url, frameName: '', features, disposition, referrer: { url: '', policy: 'default' }
})

const OPENER = { url: 'https://news.example/story', partition: undefined }

function hostWith (withDoor = true, blocked = false, ownPage?: boolean) {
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
    ...(ownPage === undefined ? {} : { ownPageOnly: () => ownPage }),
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
    const { host, openTab, openExternal, openGuiLink } = hostWith(true, false, true)
    expect(windowOpenHandler(host, () => OPENER)(details(url, features)).action).toBe('deny')
    expect(openGuiLink).toHaveBeenCalledOnce()
    expect(openGuiLink).toHaveBeenCalledWith(url, true)
    expect(openTab).not.toHaveBeenCalled()
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('reads the press itself and leaves it to the door: the pop-up blocker neither counts nor spends it', () => {
    processWindowBudget.reset()
    pageOpenedTabs.reset()
    const { host, popupBlocked, spendInput, openGuiLink } = hostWith(true, false, true)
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

describe('windowOpenHandler and an orvint link from a page with frames', () => {
  it('tells the door whether the page has a frame of another site, and never takes a page it cannot judge for one that has none', () => {
    for (const [ownPage, told] of [[true, true], [false, false], [undefined, false]] as const) {
      processWindowBudget.reset()
      pageOpenedTabs.reset()
      const { host, openGuiLink } = hostWith(true, false, ownPage)
      windowOpenHandler(host, () => OPENER)(details('orvint://GUI/orivon.ipfs'))
      expect(openGuiLink).toHaveBeenCalledWith('orvint://GUI/orivon.ipfs', told)
    }
  })

  /** The door as the shell wires it for a window open (`openGuiLink` of `../../sessions/permission-gate.ts`), over a page with the frames given and a press that is or is not there. */
  function wired (frames: readonly string[], pressed: boolean) {
    const page: FramedPage = { getURL: () => OPENER.url, mainFrame: { framesInSubtree: [OPENER.url, ...frames].map((url) => ({ url, origin: new URL(url).origin })) } }
    const open = vi.fn<(name: string, tab: object) => void>()
    const log = vi.fn<(line: string) => void>()
    const spend = vi.fn(() => () => {})
    const tab = {}
    const door = createGuiLinks<object>({ fresh: () => pressed, spend, open, log })
    const { host } = hostWith(true, false)
    const opened = { ...host, ownPageOnly: () => ownPageOnly(page), openGuiLink: (url: string, ownPage: boolean) => { door(tab, url, originFromUrl(page.getURL()), ownPage) } }
    processWindowBudget.reset()
    pageOpenedTabs.reset()
    windowOpenHandler(opened, () => OPENER)(details('orvint://GUI/orivon.ipfs'))
    return { open, log, spend }
  }

  it('opens the page of a package for a press in a page with no frame, and in one whose frames are its own site\'s', () => {
    for (const frames of [[], ['https://news.example/embed', 'https://news.example/video?x=1']]) {
      const { open, log } = wired(frames, true)
      expect(open, frames.join()).toHaveBeenCalledWith('orivon.ipfs', expect.anything())
      expect(log).not.toHaveBeenCalled()
    }
  })

  it('opens nothing, and spends no press, when a frame of another site is in the page, however deep or blank, though the page was pressed', () => {
    for (const frame of ['https://ads.example/slot', 'https://news.example:8443/', 'http://news.example/', 'about:blank', 'data:text/html,x']) {
      const { open, log, spend } = wired(['https://news.example/embed', frame], true)
      expect(open, frame).not.toHaveBeenCalled()
      expect(spend, frame).not.toHaveBeenCalled()
      expect(log.mock.calls.join('\n'), frame).toMatch(/frame of another site/)
    }
  })

  it('opens nothing when nobody pressed, whatever the frames are', () => {
    for (const frames of [[], ['https://ads.example/slot']]) {
      const { open, spend } = wired(frames, false)
      expect(open).not.toHaveBeenCalled()
      expect(spend).not.toHaveBeenCalled()
    }
  })
})
