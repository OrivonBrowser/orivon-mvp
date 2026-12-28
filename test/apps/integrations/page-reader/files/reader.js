// A page that reads a web page on its own behalf (`context.use`, with the code declared in its `uses`) and reports what came back as JSON text, so a
// spec reads what an integration that is itself a caller sees of WEB_FETCH_0_1: the page as text, or the code of the error that ended the call.
const CODE = 'WEB_FETCH_0_1'

window.orivonIntegration.provide('READ_0_1@page-reader.eth', {
  read: async (context, url) => {
    const seen = { value: null, error: null }
    try {
      const handle = await context.use(CODE)
      if (handle === null) return JSON.stringify({ ...seen, error: 'no-handle' })
      seen.value = await handle.fetchText(url)
    } catch (error) {
      seen.error = error?.code ?? String(error)
    }
    return JSON.stringify(seen)
  },
  holds: async (context) => {
    const handle = await context.use(CODE)
    return JSON.stringify(handle === null ? null : Object.keys(handle).filter((name) => name !== 'code').sort())
  }
})
