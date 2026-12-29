// A tunnel that relays every stream it is asked for through its own sockets to the target, and records what it was asked. It is
// the simplest honest tunnel there is: the bytes of a connection go in one side of the browser's stream and out of a socket the
// page opened with `orivonIntegration.net`.
window.__relayed = []

const open = async (target) => {
  window.__relayed.push({ host: target.host, port: target.port, isolation: target.isolation, keys: Object.keys(target).sort() })
  // The two answers a far end gives, by the first label of the name: it does not exist, or it said no.
  const said = { nxdomain: 'notFound', 'closed-door': 'reset' }[target.host.split('.')[0]]
  if (said !== undefined) throw Object.assign(new Error('the far end said no'), { code: said })
  const socket = await window.orivonIntegration.net.connect({ host: target.host, port: target.port })
  return { readable: socket.readable, writable: socket.writable }
}

/** The identity of every datagram channel the browser asked for. */
window.__channels = []

// A datagram channel is one socket of the page's own, at the next of the ports its declaration may bind.
let port = window.__datagramPorts
const datagrams = async (target) => {
  window.__channels.push(target.isolation)
  const socket = await window.orivonIntegration.net.udpBind({ port: port++, scope: 'local' })
  const writer = socket.writable.getWriter()
  const close = async () => { await socket.close() }
  return {
    readable: socket.readable.pipeThrough(new TransformStream({ transform: ({ data, address, port: from }, controller) => { controller.enqueue({ data, address, port: from }) } })),
    writable: new WritableStream({ write: async ({ data, address, port: to }) => { await writer.write({ data, address, port: to, family: 'IPv4' }) }, close, abort: close })
  }
}

window.orivonIntegration.provideTunnel(open, window.__datagramPorts === undefined ? undefined : datagrams)
