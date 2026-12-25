import { describe, expect, it, vi } from 'vitest'
import { startFailed, type StartFailureSteps } from '../start-failed.js'

function steps (hasWindow: boolean) {
  return { hasWindow: () => hasWindow, record: vi.fn<StartFailureSteps['record']>(), showError: vi.fn<StartFailureSteps['showError']>(), end: vi.fn<StartFailureSteps['end']>() }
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
