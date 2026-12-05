// A page-hosted IPFS node as far as its port goes: the page takes the loopback port its declaration lists through `orivonIntegration.net.listen`, as a node page does, and relays each
// connection it accepts to the stand-in server a spec runs (`NODE_CONFIG.standIn`, a port the declaration lists a `tcp.connect` pattern for; with none, a connection is closed). The browser
// calls the node ready only while this page holds the port. `NODE_CONFIG.hold` false declares the port and never takes it. The page also provides `IPFS_0_1` as a node that holds nothing,
// which is what the install's tests of a node of that code ask of it: a content id that is none is `invalid`, and the list of pins is empty.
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

  const refuse = (code, message) => Object.assign(new Error(message), { code })
  const CID = /^(Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{50,})$/
  /** A content id this node holds nothing of: `invalid` when it is no content id, `unavailable` when it is one. */
  const holdsNothing = (_context, cid) => { throw refuse(typeof cid === 'string' && CID.test(cid) ? 'unavailable' : 'invalid', 'this node holds no content') }
  window.orivonIntegration.provide('IPFS_0_1', {
    get: holdsNothing,
    stat: holdsNothing,
    add: () => { throw refuse('unavailable', 'this node keeps no files') },
    pin: holdsNothing,
    unpin: async () => false,
    pins: async () => []
  })

  const held = (async () => {
    if (!hold) return { ok: false, code: 'not-held' }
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
})()
