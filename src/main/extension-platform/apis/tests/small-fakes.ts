// A platform core made of fakes: the handlers a part registers, and what it sends.
import { vi } from 'vitest'
import type { ExtensionCall, PlatformCore } from '../../types.js'

export const EXT = 'a'.repeat(32)
export const OTHER = 'b'.repeat(32)

export function fakeCore (options: {
  host?: Record<string, unknown>
  record?: Record<string, unknown>
  workers?: Record<number, { scope: string }>
  extensions?: Record<string, unknown>
} = {}) {
  const handlers = new Map<string, { run: (call: ExtensionCall, ...args: any[]) => unknown, permission: string | undefined }>()
  const send = vi.fn()
  const unloaded: Array<(event: unknown, extension: { id: string }) => void> = []
  const session = {
    extensions: {
      on: (_name: string, listener: (event: unknown, extension: { id: string }) => void) => { unloaded.push(listener) },
      getExtension: (id: string) => options.extensions?.[id] ?? null
    },
    serviceWorkers: { getAllRunning: () => options.workers ?? {} }
  }
  const core = {
    session,
    host: options.host ?? {},
    record: options.record ?? {},
    router: {
      handle: (name: string, run: never, more?: { permission?: string }) => { handlers.set(name, { run, permission: more?.permission }) },
      handleToolbar: () => {},
      send
    }
  } as unknown as PlatformCore
  const call = async (name: string, extension: Record<string, unknown>, ...args: unknown[]): Promise<any> => {
    const found = handlers.get(name)
    if (found === undefined) throw new Error(`no handler for ${name}`)
    return await found.run({ type: 'frame', sender: {}, extension } as never, ...args)
  }
  return {
    core,
    session,
    handlers,
    send,
    call,
    unload: (id: string) => { for (const listener of unloaded) listener({}, { id }) }
  }
}
