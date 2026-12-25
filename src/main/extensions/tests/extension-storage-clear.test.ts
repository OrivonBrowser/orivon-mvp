import { describe, expect, it, vi } from 'vitest'

let loads: () => Promise<void> = async () => {}
const destroyed = vi.fn()
vi.mock('electron', () => ({
  BrowserWindow: class {
    webContents = { executeJavaScript: async () => {} }
    loadURL (): Promise<void> { return loads() }
    destroy (): void { destroyed() }
  }
}))

const { clearChromeStorage, CLEAR_LIMIT_MS } = await import('../extension-storage-clear.js')

describe('clearChromeStorage', () => {
  it('empties the storage and closes its window', async () => {
    await clearChromeStorage({} as never, 'a'.repeat(32))
    expect(destroyed).toHaveBeenCalledTimes(1)
  })

  it('gives up on a page that never answers, so what waits on it goes on', async () => {
    vi.useFakeTimers()
    destroyed.mockClear()
    loads = () => new Promise(() => {})
    const done = expect(clearChromeStorage({} as never, 'a'.repeat(32))).rejects.toThrow()
    await vi.advanceTimersByTimeAsync(CLEAR_LIMIT_MS)
    await done
    expect(destroyed).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
  })
})
