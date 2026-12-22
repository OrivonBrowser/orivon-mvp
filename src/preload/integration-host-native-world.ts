// The one function handed to `contextBridge.executeInMainWorld` that stands `orivonIntegration.native`. SERIALISED (Function.prototype.toString) and
// re-evaluated fresh in the main world, so every helper it needs is declared INSIDE its own body: no free variables, no imports. It leaves one thing
// on `target`, `orivon.integration-native`, which `installHostApi` takes in the same synchronous preload turn and removes. A connection's lines are
// asked for only as the page reads them, so a program is never read far ahead of the integration; its end is heard whether they are read or not.
import type { HostNativeBridge } from './integration-host-native.js'

export function installHostNative (bridge: HostNativeBridge, target: object = typeof window === 'undefined' ? {} : window): void {
  function revived (error: unknown): Error {
    const candidate = (typeof error === 'object' && error !== null ? error : {}) as { message?: unknown, code?: unknown, platformCode?: unknown }
    const made = new Error(typeof candidate.message === 'string' ? candidate.message : 'the browser could not do this') as Error & { code: string, platformCode?: string }
    made.name = 'OrivonError'
    made.code = typeof candidate.code === 'string' ? candidate.code : 'unavailable'
    if (typeof candidate.platformCode === 'string') made.platformCode = candidate.platformCode
    return made
  }
  const closedError = (): Error => revived({ code: 'closed', message: 'the connection was abandoned' })

  function connectionOver (id: string): object {
    let over = false
    const lines = new ReadableStream<string>({
      pull: async (controller) => {
        let read
        try {
          read = await bridge.read(id)
        } catch (error) {
          // A connection the integration closed has nothing left to read.
          if ((error as { code?: unknown } | null)?.code === 'closed' || over) { controller.close(); return }
          controller.error(revived(error))
          return
        }
        if (read.lines === undefined) { controller.close(); return }
        for (const line of read.lines) controller.enqueue(line)
      },
      cancel: async () => { over = true; await bridge.close(id).catch(() => undefined) }
    })
    const closed = bridge.wait(id).then(
      (end) => Object.freeze({ code: end.code, errors: end.errors }),
      () => Object.freeze({ code: null, errors: '' })
    )
    return Object.freeze({
      lines,
      closed,
      send: async (line: unknown): Promise<void> => {
        try {
          if (typeof line !== 'string') throw { code: 'invalid', message: 'send takes a line of text' }
          await bridge.send(id, line)
        } catch (error) {
          throw revived(error)
        }
      },
      close: async (): Promise<void> => {
        over = true
        try {
          await bridge.close(id)
        } catch (error) {
          throw revived(error)
        }
      }
    })
  }

  const native = Object.freeze({
    connect: async (options: unknown): Promise<object> => {
      const given = (typeof options === 'object' && options !== null ? options : {}) as { program?: unknown, command?: unknown, slots?: unknown, signal?: AbortSignal }
      const signal = given.signal
      if (signal?.aborted === true) throw closedError()
      // Read here as data: the browser checks every part of it.
      let slots: unknown
      if (given.slots !== undefined) slots = typeof given.slots === 'object' && given.slots !== null ? Object.fromEntries(Object.entries(given.slots as Record<string, unknown>)) : given.slots
      const opening = bridge.connect({ program: given.program, command: given.command, ...(slots === undefined ? {} : { slots }) }).then((made) => made.id, (error: unknown) => { throw revived(error) })
      if (signal === undefined) return connectionOver(await opening)
      const id = await new Promise<string>((resolve, reject) => {
        const stop = (): void => {
          reject(closedError())
          // What was already starting is ended when it arrives.
          opening.then(async (late) => { await bridge.close(late) }).catch(() => undefined)
        }
        signal.addEventListener('abort', stop, { once: true })
        opening.then((made) => { signal.removeEventListener('abort', stop); resolve(made) }, (error: unknown) => { signal.removeEventListener('abort', stop); reject(error as Error) })
      })
      return connectionOver(id)
    }
  })
  Reflect.defineProperty(target, Symbol.for('orivon.integration-native'), { value: native, writable: false, configurable: true, enumerable: false })
}
