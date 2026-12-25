// A stand-in for a system whose positioned writes ignore O_APPEND (macOS
// does; Linux and Windows append whatever position is named): a write that
// names a position on a handle opened to append lands at that position, and a
// write that names none still goes to the end. Both of Node's write paths are
// covered, the promise handle's `write` and the `fs.write` a stream calls, so
// a test fails on every system if either passes a position to such a handle.
//
// Use from a test file, one line for each module the code under test imports:
//
//   vi.mock('node:fs/promises', async (original) => (await import(<here>)).promisesMock(await original()))
//   vi.mock('node:fs', async (original) => (await import(<here>)).fsMock(await original()))

type Fs = typeof import('node:fs')
type Promises = typeof import('node:fs/promises')

/** fd of an append handle -> a second descriptor of the same file, opened without O_APPEND. */
const positional = new Map<number, number>()

export function promisesMock (real: Promises): Promises {
  const open = (async (path: string, flags?: string, mode?: number) => {
    const handle = await real.open(path, flags, mode)
    if (typeof flags !== 'string' || !flags.startsWith('a')) return handle
    const second = await real.open(path, 'r+')
    positional.set(handle.fd, second.fd)
    const write = async (buffer: Uint8Array, offset: number, length: number, position: number | null): Promise<unknown> =>
      await (typeof position === 'number' ? second.write(buffer, offset, length, position) : handle.write(buffer, offset, length, null))
    const close = async (): Promise<void> => {
      positional.delete(handle.fd)
      await second.close()
      await handle.close()
    }
    return new Proxy(handle, {
      get (target, key) {
        if (key === 'write') return write
        if (key === 'close') return close
        const value = Reflect.get(target, key) as unknown
        return typeof value === 'function' ? value.bind(target) : value
      }
    })
  }) as Promises['open']
  return { ...real, open }
}

export function fsMock (real: Fs): Fs {
  const write = (fd: number, buffer: Uint8Array, offset: number, length: number, position: number | null | undefined, done: (error: NodeJS.ErrnoException | null, written: number, buffer: Uint8Array) => void): void => {
    const target = typeof position === 'number' ? positional.get(fd) ?? fd : fd
    real.write(target, buffer, offset, length, position ?? null, done as never)
  }
  // The caller's own `close` is kept: the adapter lends its streams a descriptor they must not close.
  const createWriteStream = ((path: string, options: { fs?: { close: typeof real.close } }) =>
    real.createWriteStream(path, { ...options, fs: { open: real.open, write, close: options.fs?.close ?? real.close } })) as unknown as Fs['createWriteStream']
  return { ...real, createWriteStream }
}
