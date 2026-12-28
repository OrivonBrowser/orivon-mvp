// A page that answers STREAM_0_1@streams.eth with streams, and says what happened to each for a spec to read with the host seam's `call`.
// `window.nodeName` (a.js or b.js, loaded first) tells two copies of the page apart. `setMode` makes `count` fail before its first
// item ('refuse') or after it ('drop'), which is how a spec has the router fall back to the other copy, or not.
const CODE = 'STREAM_0_1@streams.eth'
const state = { name: window.nodeName, started: [], cancelled: [], left: [] }
let mode = 'serve'
window.nodeState = () => state
window.resetNodeState = () => { state.started.length = 0; state.cancelled.length = 0; state.left.length = 0; return true }
window.setMode = (next) => { mode = next; return mode }

const refuse = (code, message) => Object.assign(new Error(message), { code })

/** Resolves after `ms`, or at once when the browser withdraws the call. */
const pause = (ms, signal) => new Promise((resolve) => {
  const timer = setTimeout(resolve, ms)
  signal.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
})

/** Notes that the function started, and when the browser withdrew it. */
function track (context, fn) {
  state.started.push(fn)
  context.signal.addEventListener('abort', () => { state.cancelled.push(fn) }, { once: true })
}

/** Runs `body` as the stream of `fn`, noting when the browser gave the stream back. */
function streamOf (fn, body) {
  return (async function * () {
    try {
      return yield * body()
    } finally {
      state.left.push(fn)
    }
  })()
}

window.orivonIntegration.provide(CODE, {
  ping: () => 1,
  count: (context, from, to) => {
    track(context, 'count')
    return streamOf('count', async function * () {
      if (mode === 'refuse') throw refuse('unavailable', 'this copy cannot serve a stream now')
      let sent = 0
      for (let number = from; number <= to; number++) {
        if (context.signal.aborted) break
        yield number
        sent += 1
        if (mode === 'drop' && sent === 1) throw refuse('unavailable', 'this copy lost its source after the first item')
      }
      return { sent }
    })
  },
  trickle: (context, count, everyMs) => {
    track(context, 'trickle')
    return streamOf('trickle', async function * () {
      let sent = 0
      for (let number = 0; number < count && !context.signal.aborted; number++) {
        yield number
        sent += 1
        await pause(everyMs, context.signal)
      }
      return { sent }
    })
  },
  slow: (context, pauseMs) => {
    track(context, 'slow')
    return streamOf('slow', async function * () {
      yield 1
      await pause(pauseMs, context.signal)
      if (context.signal.aborted) return { sent: 1 }
      yield 2
      return { sent: 2 }
    })
  },
  big: (context) => {
    track(context, 'big')
    return streamOf('big', async function * () {
      yield 'small'
      yield 'x'.repeat(70_000)
      return { sent: 2 }
    })
  },
  stubborn: (context) => {
    track(context, 'stubborn')
    // The signal is noted above and ignored here: once the first item is out this stream never produces another or ends.
    return streamOf('stubborn', async function * () {
      yield 1
      await new Promise(() => {})
      return { sent: 1 }
    })
  }
})
