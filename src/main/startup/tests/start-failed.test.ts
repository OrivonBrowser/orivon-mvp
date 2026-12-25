import { describe, expect, it, vi } from 'vitest'
import { startFailed } from '../start-failed.js'

function steps (hasWindow: boolean): { hasWindow: () => boolean, record: ReturnType<typeof vi.fn>, showError: ReturnType<typeof vi.fn>, end: ReturnType<typeof vi.fn> } {
  return { hasWindow: () => hasWindow, record: vi.fn(), showError: vi.fn(), end: vi.fn() }
}

describe('a start that threw', () => {
  it('says why and ends the process when no window was made', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const given = steps(false)
    startFailed(new Error('no disk'), given)
    expect(given.record).toHaveBeenCalledOnce()
    expect(given.showError).toHaveBeenCalledWith('Orivon failed to start', 'no disk')
    expect(given.end).toHaveBeenCalledOnce()
  })

  it('records it and keeps the browser running when a window is on screen', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const given = steps(true)
    startFailed(new Error('no disk'), given)
    expect(given.record).toHaveBeenCalledOnce()
    expect(given.showError).not.toHaveBeenCalled()
    expect(given.end).not.toHaveBeenCalled()
  })
})
