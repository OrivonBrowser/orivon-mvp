// The site-info popup is sized to its page, with no fixed cap: the main page of a verifier-served Web3site (Loaded from,
// Uses, permissions, Site settings) is taller than a 460 px cap, which would cut its last row off while the window still
// has room below it.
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
  createSiteInfoPanel(WINDOW as never, {} as never, {} as never, '', () => undefined, () => {}, () => {}, () => {}, () => {}, {} as never, () => {}, () => {}, () => {}, () => {}, '')
  return specs[0] as PopoverSpec
}

describe('the site-info popup height', () => {
  it('shows a main page of 620 px whole when the window has room for it', () => {
    const spec = siteInfoSpec()
    expect(spec.maxHeight ?? Number.POSITIVE_INFINITY).toBeGreaterThanOrEqual(620)
    expect(popoverBounds(WINDOW as never, KEY_BUTTON, 'left', 620, spec.maxHeight ?? Number.POSITIVE_INFINITY).height).toBe(620)
  })

  it('still stops at the window\'s lower edge and scrolls inside, for a page taller than the window', () => {
    const bounds = popoverBounds(WINDOW as never, KEY_BUTTON, 'left', 2000, siteInfoSpec().maxHeight ?? Number.POSITIVE_INFINITY)
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(800 - 8)
    expect(bounds.height).toBeGreaterThan(460)
  })
})
