// The package's own page. It asks for the code its drawing declaration uses and for one that declaration does not use, and writes what it was given, and what its surface holds, into
// window.__state for a spec to read. It provides nothing: the surface it is given has no `provide`.
const QUOTE = '__QUOTE__'
const OTHER = '__OTHER__'
const state = { surface: [], has: {}, orivon: typeof window.orivon, quote: null, other: null, done: false }
window.__state = state

const seen = (error) => ({ error: error?.code ?? String(error) })

async function asked (host, code, call) {
  try {
    const handle = await host.use(code)
    if (handle === null) return { handle: null }
    return { handle: Object.keys(handle).filter((name) => name !== 'code').sort(), ...(call === undefined ? {} : { value: await call(handle) }) }
  } catch (error) {
    return seen(error)
  }
}

async function run () {
  const host = window.orivonIntegration
  state.surface = Object.keys(host).sort()
  state.has = Object.fromEntries(['provide', 'net', 'secrets', 'condition', 'refusal', 'limit', 'router', 'agent', 'provideTunnel', 'onForget', 'testValue'].map((name) => [name, name in host]))
  state.quote = await asked(host, QUOTE, (handle) => handle.price('first-item'))
  state.other = await asked(host, OTHER)
  state.done = true
}

void run()
