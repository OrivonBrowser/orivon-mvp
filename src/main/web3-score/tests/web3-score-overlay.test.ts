import { describe, expect, it, vi } from 'vitest'
import type { OverlayWindow } from '../../overlays/overlay-types.js'
import { markPulse } from '../../marks/mark-pulse.js'
import { thisSiteOf, web3ScoreOverlay } from '../web3-score-overlay.js'

function attach (active: unknown = undefined) {
  const createTab = vi.fn(() => 'tab-1')
  const openInternal = vi.fn()
  const close = vi.fn()
  const handler = web3ScoreOverlay.attach({ window: { tabs: { createTab, openInternal, getState: () => ({ activeTabId: active === undefined ? null : 'tab-9' }), liveWebContents: () => active } }, close } as unknown as OverlayWindow)
  return { handler, createTab, openInternal, close }
}

describe('the Web3 Score card', () => {
  it('is kept fresh, so a mark on another tab never shows the last tab\'s level', () => {
    expect(web3ScoreOverlay.keep).toBe('fresh')
  })

  it('marks no level when the shield opens it on a new tab', () => {
    expect(attach().handler.show?.(undefined)).toEqual({ site: undefined, marks: false })
  })

  it('marks the level a mark sends, and only a real one', () => {
    const { handler } = attach()
    expect(handler.show?.({ level: 3, unscored: false })).toEqual({ site: { level: 3, unscored: false, unprotected: false } , marks: false })
    expect(handler.show?.({ level: 2, unscored: true })).toEqual({ site: { level: 2, unscored: true, unprotected: false } , marks: false })
    expect(handler.show?.({ level: 1, unscored: false, unprotected: true })).toEqual({ site: { level: 1, unscored: false, unprotected: true } , marks: false })
    expect(handler.show?.({ level: 2, unscored: false, unprotected: true })).toEqual({ site: { level: 2, unscored: false, unprotected: false } , marks: false })
    for (const bad of [{ level: 9 }, { level: '2' }, 'x', null, []]) expect(thisSiteOf(bad), JSON.stringify(bad)).toBeUndefined()
  })

  it('carries the look of a judged level, read again, and none for a level this browser observed', () => {
    const added = { id: 'audited', label: 'Audited', tone: '#2563eb', ink: { light: '#1e3a8a', dark: '#bfdbfe' }, icon: undefined, note: undefined }
    const look = { by: 'Attila', level: 4 as const, graded: undefined, added }
    expect(thisSiteOf({ level: 4, look })?.look).toEqual(look)
    expect(thisSiteOf({ level: 2, unscored: true, look })?.look).toBeUndefined()
    expect(thisSiteOf({ level: 1, unprotected: true, look })?.look).toBeUndefined()
    expect(thisSiteOf({ level: 4, look: { ...look, added: { ...added, tone: 'red' } } })?.look).toBeUndefined()
    expect(thisSiteOf({ level: 4, look: 'x' })?.look).toBeUndefined()
  })

  it('opens the official docs at the .eth name for "How scores work", and closes', () => {
    const { handler, createTab, close } = attach()
    handler.request({ type: 'learn' })
    expect(createTab).toHaveBeenCalledExactlyOnceWith('https://docs.orivonstack.eth/docs/using/web3-score')
    expect(close).toHaveBeenCalledOnce()
  })

  it('opens the provider setting for "Choose a score provider"', () => {
    const { handler, openInternal } = attach()
    handler.request({ type: 'provider' })
    expect(openInternal).toHaveBeenCalledExactlyOnceWith('settings', '/web3')
  })

  it('does nothing for a request it does not list', () => {
    const { handler, createTab, openInternal } = attach()
    handler.request({ type: 'other' })
    expect(createTab).not.toHaveBeenCalled()
    expect(openInternal).not.toHaveBeenCalled()
  })

  it('offers to pulse the marks of the tab in front only while it has some, and pulses them on request', () => {
    const contents = { id: 7 }
    const pulsed: unknown[] = []
    markPulse.bind({ has: (found) => found === contents, pulse: (found) => { pulsed.push(found); return true } })
    try {
      const { handler, close } = attach(contents)
      expect(handler.show?.(undefined)).toMatchObject({ marks: true })
      expect(attach({ id: 8 }).handler.show?.(undefined)).toMatchObject({ marks: false })
      handler.request({ type: 'marks' })
      expect(pulsed).toEqual([contents])
      expect(close).toHaveBeenCalledOnce()
    } finally {
      markPulse.bind(undefined)
    }
  })

  it('pulses nothing when the tab in front is not a page', () => {
    markPulse.bind({ has: () => true, pulse: () => { throw new Error('pulsed') } })
    try {
      expect(() => { attach().handler.request({ type: 'marks' }) }).not.toThrow()
    } finally {
      markPulse.bind(undefined)
    }
  })
})
