// A page that answers METER_0_1@meters.eth and keeps a record of every call it was asked, so a spec can tell a call the browser
// refused from one it sent here: `window.meterState()` lists the functions asked, those the browser withdrew and those whose stream
// was given back. `spend` and `stream` report the tokens their request names; `silent` and a stream cut off report none.
const CODE = 'METER_0_1@meters.eth'
const state = { asked: [], cancelled: [], left: [] }
window.meterState = () => state
window.resetMeterState = () => { state.asked.length = 0; state.cancelled.length = 0; state.left.length = 0; return true }

/** Resolves after `ms`, or at once when the browser withdraws the call. */
const pause = (ms, signal) => new Promise((resolve) => {
  const timer = setTimeout(resolve, ms)
  signal.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
})

window.orivonIntegration.provide(CODE, {
  free: () => {
    state.asked.push('free')
    return 1
  },
  spend: (context, request) => {
    state.asked.push('spend')
    return { text: 'done', usage: { tokens: request.report } }
  },
  silent: () => {
    state.asked.push('silent')
    return { text: 'done' }
  },
  stream: (context, request) => {
    state.asked.push('stream')
    context.signal.addEventListener('abort', () => { state.cancelled.push('stream') }, { once: true })
    return (async function * () {
      try {
        for (let word = 0; word < request.items && !context.signal.aborted; word++) {
          yield `word ${word}`
          await pause(request.everyMs, context.signal)
        }
        return { usage: { tokens: request.report } }
      } finally {
        state.left.push('stream')
      }
    })()
  }
})
