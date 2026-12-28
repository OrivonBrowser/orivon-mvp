// What a spec asks of a hosted page: what it was handed and what it can reach. Loaded by the node and by the logic sibling of the
// same site, so the two are measured with the same code. Each answer is plain data; a refusal says its code.
const codeOf = (error) => (typeof error?.code === 'string' ? error.code : `threw ${String(error?.name)}: ${String(error?.message)}`)

/** What `orivonIntegration` carries, and whether the page's own `fetch` was replaced by the routed one. */
window.probeSurface = () => ({
  keys: Object.keys(window.orivonIntegration ?? {}).sort(),
  routerKeys: Object.keys(window.orivonIntegration?.router ?? {}).sort(),
  netKeys: Object.keys(window.orivonIntegration?.net ?? {}).sort(),
  nativeFetch: /\[native code\]/.test(Function.prototype.toString.call(window.fetch))
})

/** One call of `orivonIntegration.router`: `op` is open or close, and the answer is the router's word or the code of a refusal. */
window.probeRouter = async ({ op, port }) => {
  const router = window.orivonIntegration?.router
  if (router === undefined) return { ok: false, code: 'no router' }
  try {
    return { ok: true, value: await router[op](port) }
  } catch (error) {
    return { ok: false, code: codeOf(error) }
  }
}

/** One request for a socket or a lookup, made through `orivonIntegration.net`. A socket that opened is closed again. */
window.probeNet = async ({ kind, host, port, hostname, localPort }) => {
  const net = window.orivonIntegration?.net
  if (net === undefined) return { ok: false, code: 'no net' }
  try {
    if (kind === 'lookup') return { ok: true, addresses: (await net.lookup({ hostname })).map((entry) => entry.address) }
    const socket = kind === 'connectSecure' ? await net.connectSecure({ host, port }) : await net.connect({ host, port, ...(localPort === undefined ? {} : { localPort }) })
    await socket.close()
    return { ok: true }
  } catch (error) {
    return { ok: false, code: codeOf(error) }
  }
}

/** One request for a listener or a datagram socket, made through `orivonIntegration.net`. A socket that opened is closed again. */
window.probeBind = async ({ kind, port, scope }) => {
  const net = window.orivonIntegration?.net
  if (net === undefined) return { ok: false, code: 'no net' }
  try {
    const socket = kind === 'udpBind' ? await net.udpBind({ port, scope }) : await net.listen({ port, scope })
    const { localPort } = socket
    await socket.close()
    return { ok: true, localPort }
  } catch (error) {
    return { ok: false, code: codeOf(error) }
  }
}

const kept = new Map()

/** A listener a spec asks a page to keep: `probeHold` opens it and leaves it open (its local port is the key), `probeRelease` closes it again. */
window.probeHold = async ({ port, scope }) => {
  const net = window.orivonIntegration?.net
  if (net === undefined) return { ok: false, code: 'no net' }
  try {
    const socket = await net.listen({ port, scope })
    kept.set(socket.localPort, socket)
    return { ok: true, localPort: socket.localPort }
  } catch (error) {
    return { ok: false, code: codeOf(error) }
  }
}

window.probeRelease = async (port) => {
  const socket = kept.get(port)
  kept.delete(port)
  await socket?.close()
  return socket !== undefined
}

/** A fetch of `url` by the page itself: the status and the start of the text, or why it failed. */
window.probeFetch = async (url) => {
  try {
    const response = await fetch(url)
    return { ok: true, status: response.status, text: (await response.text()).slice(0, 200) }
  } catch (error) {
    return { ok: false, error: `${String(error?.name)}: ${String(error?.message)}` }
  }
}

/** Writes `value` to the page's storage when given one, and says what the storage holds: the sibling of one site reads the same key. */
window.probeStore = (value) => {
  if (typeof value === 'string') localStorage.setItem('probe', value)
  return localStorage.getItem('probe')
}

/** One call of `orivonIntegration.secrets`: `op` is available, encrypt or decrypt, and bytes go in and come out as plain arrays. */
window.probeSecrets = async ({ op, bytes }) => {
  const secrets = window.orivonIntegration?.secrets
  if (secrets === undefined) return { ok: false, code: 'no secrets' }
  try {
    if (op === 'available') return { ok: true, value: await secrets.available() }
    return { ok: true, value: Array.from(await secrets[op](Uint8Array.from(bytes))) }
  } catch (error) {
    return { ok: false, code: codeOf(error) }
  }
}
