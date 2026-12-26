// The part of `electron` the router touches, apart from the fixtures so that a mock factory can load it alone.
import { vi } from 'vitest'

export const ipc = { handled: new Map<string, (...args: any[]) => any>(), heard: new Map<string, (...args: any[]) => any>() }

export const electronMock = (): Record<string, unknown> => ({
  session: { fromPartition: vi.fn() },
  ipcMain: {
    handle: vi.fn((channel: string, listener: (...args: any[]) => any) => { ipc.handled.set(channel, listener) }),
    on: vi.fn((channel: string, listener: (...args: any[]) => any) => { ipc.heard.set(channel, listener) })
  }
})
