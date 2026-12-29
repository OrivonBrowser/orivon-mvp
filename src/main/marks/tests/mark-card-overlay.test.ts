import { describe, expect, it, vi } from 'vitest'
import type { OverlayWindow } from '../../overlays/overlay-types.js'
import { OVERLAYS } from '../../overlays/overlays.js'
import { MARK_CARD_OVERLAY, markCardOverlay } from '../mark-card-overlay.js'

const CARD = { subject: 'ipfs://bafy', origin: 'https://shop.example', graded: 'web25', level: 3, provider: 'P', look: undefined, why: 'judged', warnings: [], placedUnprotected: false }

function attach () {
  const createTab = vi.fn(() => 'tab-1')
  const openInternal = vi.fn()
  const close = vi.fn()
  const handler = markCardOverlay.attach({ window: { tabs: { createTab, openInternal } }, close } as unknown as OverlayWindow)
  return { handler, createTab, openInternal, close }
}

describe('the Web3 mark card', () => {
  it('is registered, kept fresh and anchored like the Web3 Score card, under the pill', () => {
    expect(OVERLAYS).toContain(markCardOverlay)
    expect(markCardOverlay).toMatchObject({ name: MARK_CARD_OVERLAY, keep: 'fresh', layer: 'popup', focus: 'take', placement: { kind: 'anchor', align: 'left' } })
  })

  it('replies to a show with the card main wrote, read again, and with none for anything else', () => {
    const { handler } = attach()
    expect(handler.show?.(CARD)).toEqual({ card: CARD })
    for (const bad of [undefined, null, 'x', { ...CARD, graded: 'web9' }, { ...CARD, level: 7 }, { ...CARD, warnings: 'x' }]) expect(handler.show?.(bad)).toEqual({ card: undefined })
  })

  it('opens the provider setting and the explanation, and does nothing for a request it does not list', () => {
    const { handler, openInternal, createTab, close } = attach()
    handler.request({ type: 'provider' })
    expect(openInternal).toHaveBeenCalledExactlyOnceWith('settings', '/web3')
    handler.request({ type: 'learn' })
    expect(createTab).toHaveBeenCalledOnce()
    expect(close).toHaveBeenCalledTimes(2)
    handler.request({ type: 'other' })
    handler.request('x')
    expect(openInternal).toHaveBeenCalledOnce()
  })
})
