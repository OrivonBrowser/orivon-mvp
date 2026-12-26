// Electron for the tests: the context bridge sends each function to `page` as source text, and a callback crossing it
// arrives as a new function each time. Apart from the harness, so that mocking `electron` imports nothing that needs it.
import { EventEmitter } from 'node:events'
import { runInContext } from 'node:vm'
import { vi } from 'vitest'

export const ID = 'a'.repeat(32)
export const emitter = new EventEmitter()
export const invoke = vi.fn<(channel: string, ...args: unknown[]) => Promise<unknown>>(async () => undefined)
export const send = vi.fn()
export const sendSync = vi.fn<() => unknown>(() => false)

export const realm: { page?: any } = {}
const cross = (value: unknown): unknown => typeof value === 'function' ? (...args: unknown[]) => value(...args) : value
const run = (func: () => unknown): unknown => runInContext(`(${func.toString()})()`, realm.page)

export const electronMock = {
  ipcRenderer: {
    invoke: (channel: string, ...args: unknown[]) => invoke(channel, ...args),
    send: (channel: string, ...args: unknown[]) => { send(channel, ...args) },
    sendSync: () => sendSync(),
    on: (channel: string, listener: (...args: unknown[]) => void) => emitter.on(channel, listener),
    removeListener: (channel: string, listener: (...args: unknown[]) => void) => emitter.removeListener(channel, listener)
  },
  contextBridge: {
    exposeInMainWorld: (name: string, value: Record<string, (...a: unknown[]) => unknown>) => {
      realm.page[name] = Object.fromEntries(Object.entries(value).map(([key, fn]) => [key, (...args: unknown[]) => fn(...args.map(cross))]))
    },
    executeInMainWorld: ({ func }: { func: () => unknown }) => run(func)
  },
  webFrame: {}
}
