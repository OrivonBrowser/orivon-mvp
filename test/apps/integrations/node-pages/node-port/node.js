// A page-hosted network node as far as its port goes: the page takes the loopback port its declaration lists through `orivonIntegration.net.listen`, as a node page does, and relays each
// connection it accepts to the stand-in server a spec runs (`NODE_CONFIG.standIn`, a port the declaration lists a `tcp.connect` pattern for; with none, a connection is closed). The browser
// calls the node ready only while this page holds the port. `NODE_CONFIG.hold` false declares the port and never takes it, and `'when-told'` takes it once a spec calls `takePort`, as a node
// that is slow to start does. What the page provides is `provides.js`, loaded before this file: a node that
// holds nothing, which is what the install's tests of its code ask of it.
;(() => {
  const net = window.orivonIntegration.net
  const { port, standIn, hold } = window.NODE_CONFIG

  /** One accepted connection, carried to the stand-in and back until either side ends it, then closed on both. */
  async function relay (inbound) {
    let outbound
    try {
      if (standIn === null) throw new Error('no stand-in to carry the connection to')
      outbound = await net.connect({ host: '127.0.0.1', port: standIn })
      await Promise.all([inbound.readable.pipeTo(outbound.writable), outbound.readable.pipeTo(inbound.writable)])
    } catch {
      // A connection that cannot be carried is closed below; the listener goes on accepting.
    } finally {
      await Promise.allSettled([inbound.close(), outbound?.close()])
    }
  }

  /** Reads connections as they arrive, each one carried on its own. */
  async function accept (server) {
    const reader = server.connections.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return
      void relay(value)
    }
  }

  let tell
  const told = hold === 'when-told' ? new Promise((resolve) => { tell = resolve }) : undefined

  const held = (async () => {
    if (!hold) return { ok: false, code: 'not-held' }
    await told
    try {
      const server = await net.listen({ port, scope: 'local' })
      void accept(server).catch(() => {})
      return { ok: server.localPort === port, localPort: server.localPort }
    } catch (error) {
      return { ok: false, code: typeof error?.code === 'string' ? error.code : `threw ${String(error)}` }
    }
  })()

  /** Whether the page holds the port its declaration lists, and which port it holds: what a spec reads in place of asking for a listener on a port the page already has. */
  window.probeHeld = async () => await held

  /** Takes the port now, for a page that was told to wait; answers as `probeHeld` does. */
  window.takePort = async () => {
    tell?.()
    return await held
  }
})()
