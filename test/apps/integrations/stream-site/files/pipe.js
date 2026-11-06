// A page that streams the numbers another code streams, each times ten, so a stream can be watched crossing an integration that is itself
// a caller: `pipe` asks inside the call it answers (`context.use`), `pipeOwn` on the integration's own behalf. What happened to each is
// for a spec to read with the host seam's `call`.
const SOURCE = 'STREAM_0_1@streams.eth'
const state = { started: [], cancelled: [], left: [] }
window.pipeState = () => state
window.resetPipeState = () => { state.started.length = 0; state.cancelled.length = 0; state.left.length = 0; return true }

function piped (fn, context, use, count, everyMs) {
  state.started.push(fn)
  let source
  // The browser no longer wants the numbers: the stream this page reads is ended too, so a read still waiting for its next number is let go.
  context.signal.addEventListener('abort', () => { state.cancelled.push(fn); source?.cancel() }, { once: true })
  return (async function * () {
    try {
      const handle = await use(SOURCE)
      if (handle === null) throw Object.assign(new Error('nothing answers the numbers'), { code: 'unavailable' })
      source = handle.trickle(count, everyMs)
      for await (const number of source) yield number * 10
      return await source.result
    } finally {
      source?.cancel()
      state.left.push(fn)
    }
  })()
}

window.orivonIntegration.provide('PIPE_0_1@streams.eth', {
  pipe: (context, count, everyMs) => piped('pipe', context, context.use, count, everyMs),
  pipeOwn: (context, count, everyMs) => piped('pipeOwn', context, window.orivonIntegration.use, count, everyMs)
})
