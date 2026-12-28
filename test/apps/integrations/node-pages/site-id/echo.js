// A page that answers ECHO_0_1@siteids.eth and records what it was handed, as the recorder does. Beside the plain `visit`, three functions put the id of the context into what the page gives back (an answer, a failure's words,
// a stream's item), which the browser must refuse, and two call the recorder: `relay` inside the call it answers, so the recorder is handed the id of the pair of the site and this page, and `own` on the page's own behalf,
// which serves no site.
const RECORDER = 'RECORDER_0_1@siteids.eth'

/** Asks the recorder to visit with `label`, through `use`, or fails `unavailable` when nothing answers. */
async function visitRecorder (use, label) {
  const handle = await use(RECORDER)
  if (handle === null) throw window.orivonIntegration.unavailable('no recorder answers')
  return await handle.visit(label)
}

window.orivonIntegration.provide('ECHO_0_1@siteids.eth', {
  visit: (context, label) => {
    window.noteCall('visit', label, context)
    return { label }
  },
  answerWithId: (context, label) => {
    window.noteCall('answerWithId', label, context)
    return { label, said: `told ${context.siteId}` }
  },
  failWithId: (context, label) => {
    window.noteCall('failWithId', label, context)
    throw window.orivonIntegration.unavailable(`told ${context.siteId}`)
  },
  streamWithId: (context, label) => {
    window.noteCall('streamWithId', label, context)
    return (async function * () {
      yield { text: 'first' }
      yield { text: context.siteId }
      return { count: 2 }
    })()
  },
  relay: async (context, label) => {
    window.noteCall('relay', label, context)
    return await visitRecorder(context.use, `via:${label}`)
  },
  own: async (context, label) => {
    window.noteCall('own', label, context)
    return await visitRecorder(window.orivonIntegration.use, `own:${label}`)
  }
})
