// The `CodeStream` a handle gives for a function that streams its result, built in the main world over closures the isolated world
// bridged. `contextBridge` drops symbol-keyed properties and prototypes, so an object with `Symbol.asyncIterator` built on the other side
// arrives with no way to be iterated: the page's `for await` needs the object made here.
//
// `installCodeStreamBuilder` is handed to `contextBridge.executeInMainWorld` and re-evaluated in the main world from its source text, so
// everything it needs is declared INSIDE its body: no free variables, no imports. It leaves one function on `target` under
// Symbol.for('orivon.code-stream'), which `installOrivon` (a page) and `installHostApi` (an integration's host document) take from
// there in the same synchronous preload turn, so no page script gets a turn while the slot exists (./README.md's Design notes).

/** What the isolated world bridges for one open stream: the next read, and the end of the stream. */
export interface StreamSource {
  /** The next item (`done` false), or the final value (`done` true) once the stream is over. Rejects, once, with the failure that ended the stream. */
  readonly next: () => Promise<{ readonly done: boolean, readonly value: unknown }>
  /** Ends the stream and reaches the provider. */
  readonly cancel: () => void
}

/** `revive` turns what a bridged rejection carried into the page's own `Error`. */
export type MakeCodeStream = (source: StreamSource, revive: (error: unknown) => Error) => object

export function installCodeStreamBuilder (target: object = typeof window === 'undefined' ? {} : window): void {
  function makeCodeStream (source: StreamSource, revive: (error: unknown) => Error): object {
    const noop = (): void => {}
    const finished = (): IteratorResult<unknown> => ({ done: true, value: undefined })
    /** True once the stream is over for the page, however it ended. */
    let over = false
    let cancelled = false
    let settle: { resolve: (value: unknown) => void, reject: (error: unknown) => void } = { resolve: noop, reject: noop }
    const result = new Promise<unknown>((resolve, reject) => { settle = { resolve, reject } })
    // A page that only iterates never reads `result`, and its rejection must not raise an unhandled rejection; a page that does read it still sees it.
    result.catch(noop)

    async function read (): Promise<IteratorResult<unknown>> {
      if (over) return finished()
      let step: Awaited<ReturnType<StreamSource['next']>>
      try {
        step = await source.next()
      } catch (error) {
        if (cancelled) return finished()
        over = true
        const failure = revive(error)
        settle.reject(failure)
        throw failure
      }
      if (cancelled) return finished()
      if (typeof step !== 'object' || step === null) {
        over = true
        const failure = revive({ code: 'unavailable', message: 'orivon: the browser answered a stream read with something else' })
        settle.reject(failure)
        throw failure
      }
      if (step.done === true) {
        over = true
        settle.resolve(step.value)
        return finished()
      }
      return { done: false, value: step.value }
    }

    function cancel (): void {
      if (over) return
      over = true
      cancelled = true
      settle.reject(revive({ code: 'closed', message: 'orivon: the stream was cancelled' }))
      try { source.cancel() } catch { /* cancel never throws */ }
    }

    // Reads are taken one at a time, in order, as an async iterator's are.
    let turn: Promise<unknown> = Promise.resolve()
    const iterator = Object.freeze({
      __proto__: null,
      next: (): Promise<IteratorResult<unknown>> => {
        const reading = turn.then(read)
        turn = reading.then(noop, noop)
        return reading
      },
      return: async (): Promise<IteratorResult<unknown>> => {
        cancel()
        return finished()
      },
      [Symbol.asyncIterator]: (): unknown => iterator
    })
    return Object.freeze({
      __proto__: null,
      result,
      cancel,
      [Symbol.asyncIterator]: (): unknown => iterator
    })
  }
  if (!Reflect.defineProperty(target, Symbol.for('orivon.code-stream'), { value: makeCodeStream, writable: false, configurable: true, enumerable: false })) {
    throw new Error('orivon: the code-stream slot is taken')
  }
}
