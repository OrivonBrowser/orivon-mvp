import { describe, expect, it, vi } from 'vitest'
import { createExternalLinks } from '../external-links.js'
import { createGuiLinks } from '../gui-links.js'
import { fakeTab } from './fake-tab.js'

// The click and navigation route: Electron's `openExternal` question names the frame that sent the link by its last address, and the door opens the page of
// a package only when that frame is the tab's own page and the person's press stands behind it. Wired as `permission-gate.ts` wires them, with a press as
// `TabInteraction` keeps it (one mark for the whole tab, fresh until spent).

const GUI = 'orvint://GUI/orivon.ipfs'
const PAGE = 'https://shop.example/checkout'
const WINDOW = { id: 'window' }

function wired (options: { pressed: boolean, page: string | null }) {
  const state = { fresh: options.pressed }
  const open = vi.fn<(name: string, tab: object) => void>()
  const log = vi.fn<(line: string) => void>()
  const spend = vi.fn(() => { state.fresh = false; return () => { state.fresh = true } })
  const door = createGuiLinks<object>({ fresh: () => state.fresh, spend, open, log })
  const confirm = vi.fn(async () => true)
  const request = createExternalLinks({
    windowShowing: () => WINDOW,
    confirm,
    person: { fresh: () => state.fresh, spend, pageOf: () => options.page },
    guiLink: (tab, url, from, ownPage) => { door(tab, url, from, ownPage) }
  })
  return { request, open, log, spend, confirm }
}

describe('a link of the orvint scheme a click or a navigation sends', () => {
  it('opens the page of the package for a press, when the page itself sent the link', async () => {
    const { request, open, log, confirm } = wired({ pressed: true, page: 'https://shop.example' })
    expect(await request(fakeTab(), { externalURL: GUI, requestingUrl: PAGE })).toBe(false)
    expect(open).toHaveBeenCalledOnce()
    expect(open).toHaveBeenCalledWith('orivon.ipfs', expect.anything())
    expect(log).not.toHaveBeenCalled()
    expect(confirm).not.toHaveBeenCalled()
  })

  it('opens nothing, spends no press and says why when a frame of another site sent it, though the page was pressed', async () => {
    for (const requestingUrl of ['https://ads.example/slot', 'https://shop.example:8443/', 'http://shop.example/', 'https://sub.shop.example/']) {
      const { request, open, log, spend, confirm } = wired({ pressed: true, page: 'https://shop.example' })
      expect(await request(fakeTab(), { externalURL: GUI, requestingUrl }), requestingUrl).toBe(false)
      expect(open, requestingUrl).not.toHaveBeenCalled()
      expect(spend, requestingUrl).not.toHaveBeenCalled()
      expect(log.mock.calls.join('\n'), requestingUrl).toMatch(/frame of another site/)
      expect(confirm, requestingUrl).not.toHaveBeenCalled()
    }
  })

  it('opens nothing when nobody pressed, whichever frame sent it', async () => {
    for (const requestingUrl of [PAGE, 'https://ads.example/slot']) {
      const { request, open, spend } = wired({ pressed: false, page: 'https://shop.example' })
      expect(await request(fakeTab(), { externalURL: GUI, requestingUrl })).toBe(false)
      expect(open).not.toHaveBeenCalled()
      expect(spend).not.toHaveBeenCalled()
    }
  })

  it('opens nothing for a tab whose page has no origin, a blank page, whoever sent it and whoever pressed', async () => {
    for (const requestingUrl of ['about:blank', PAGE]) {
      const { request, open } = wired({ pressed: true, page: null })
      expect(await request(fakeTab(), { externalURL: GUI, requestingUrl })).toBe(false)
      expect(open).not.toHaveBeenCalled()
    }
  })

  it('keeps the press for the page: a frame of another site is refused first, and the page\'s own link after it opens', async () => {
    const { request, open, spend } = wired({ pressed: true, page: 'https://shop.example' })
    const tab = fakeTab()
    await request(tab, { externalURL: 'orvint://GUI/orivon.swarm', requestingUrl: 'https://ads.example/slot' })
    expect(open).not.toHaveBeenCalled()
    await request(tab, { externalURL: GUI, requestingUrl: PAGE })
    expect(spend).toHaveBeenCalledOnce()
    expect(open).toHaveBeenCalledOnce()
    expect(open).toHaveBeenCalledWith('orivon.ipfs', tab)
  })
})
