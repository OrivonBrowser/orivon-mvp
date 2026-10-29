// The site-info popup is sized to its page, not capped at the fixed height a popup gets by default: the main
// page of a verifier-served Web3site (Loaded from, Uses, permissions, Site settings) is taller than that cap,
// and a cap cut its last row off with the window empty below it.
import { describe, expect, it, vi } from 'vitest'
import type { PopoverSpec } from '../popover-view.js'

const { specs } = vi.hoisted(() => ({ specs: [] as unknown[] }))

vi.mock('../popover-view.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../popover-view.js')>()),
  createPopoverView: vi.fn((_win: unknown, _contentView: unknown, spec: unknown) => {
    specs.push(spec)
    return { toggle: vi.fn(), close: vi.fn(), isOpen: vi.fn(), prewarm: vi.fn(), restack: vi.fn() }
  })
}))
vi.mock('../../ipc/site-info-ipc.js', () => ({ registerSiteInfoIpc: vi.fn() }))

const { createSiteInfoPanel } = await import('../site-info-panel.js')
const { popoverBounds } = await import('../popover-view.js')

/** The 1280x800 window the visual QA runs in, with the popup's anchor under the address pill's key button. */
const WINDOW = { getContentBounds: () => ({ width: 1280, height: 800 }) }
const KEY_BUTTON = { x: 190, y: 40, width: 30, height: 30 }

function siteInfoSpec (): PopoverSpec {
  specs.length = 0
  createSiteInfoPanel(WINDOW as never, {} as never, {} as never, '', () => undefined, () => {}, () => {}, () => {}, () => {}, {} as never, () => {}, () => {}, () => {}, '')
  return specs[0] as PopoverSpec
}

describe('the site-info popup height', () => {
  it('shows a main page of 620 px whole when the window has room for it', () => {
    const { maxHeight } = siteInfoSpec()
    expect(maxHeight).toBeGreaterThanOrEqual(620)
    expect(popoverBounds(WINDOW as never, KEY_BUTTON, 'left', 620, maxHeight!).height).toBe(620)
  })

  it('still stops at the window\'s lower edge and scrolls inside, for a page taller than the window', () => {
    const { maxHeight } = siteInfoSpec()
    const bounds = popoverBounds(WINDOW as never, KEY_BUTTON, 'left', 2000, maxHeight!)
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(800 - 8)
    expect(bounds.height).toBeGreaterThan(460)
  })
})
