import { constants } from 'node:os'
import { describe, expect, it, vi } from 'vitest'
import { raiseOwnPriority } from '../own-priority.js'

const { PRIORITY_ABOVE_NORMAL, PRIORITY_BELOW_NORMAL, PRIORITY_LOW, PRIORITY_NORMAL } = constants.priority
const system = (priority: number): { getPriority: () => number, setPriority: ReturnType<typeof vi.fn<(priority: number) => void>> } => ({ getPriority: () => priority, setPriority: vi.fn<(priority: number) => void>() })

describe('the priority the browser runs with', () => {
  it.each([PRIORITY_BELOW_NORMAL, PRIORITY_LOW])('is raised to normal on Windows where it was started with %i, so that no page stands above it', (priority) => {
    const os = system(priority)
    expect(raiseOwnPriority('win32', os as never)).toBe(true)
    expect(os.setPriority).toHaveBeenCalledExactlyOnceWith(PRIORITY_NORMAL)
  })

  it.each([PRIORITY_NORMAL, PRIORITY_ABOVE_NORMAL])('stays where the person chose %i', (priority) => {
    const os = system(priority)
    expect(raiseOwnPriority('win32', os as never)).toBe(false)
    expect(os.setPriority).not.toHaveBeenCalled()
  })

  it.each(['linux', 'darwin'])('is left alone on %s, whose pages keep the priority of the browser', (platform) => {
    const os = system(PRIORITY_LOW)
    expect(raiseOwnPriority(platform, os as never)).toBe(false)
    expect(os.setPriority).not.toHaveBeenCalled()
  })

  it('is no reason not to start where the system refuses it', () => {
    const os = { getPriority: () => PRIORITY_LOW, setPriority: () => { throw new Error('EACCES') } }
    expect(raiseOwnPriority('win32', os as never)).toBe(false)
  })
})
