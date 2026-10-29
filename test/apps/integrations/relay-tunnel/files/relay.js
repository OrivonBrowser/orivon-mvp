// A tunnel that relays every stream it is asked for through its own sockets to the target, and records what it was asked. It is
// the simplest honest tunnel there is: the bytes of a connection go in one side of the browser's stream and out of a socket the
// page opened with `orivonIntegration.net`.
window.__relayed = []

window.orivonIntegration.provideTunnel(async (target) => {
  window.__relayed.push({ host: target.host, port: target.port, isolation: target.isolation, keys: Object.keys(target).sort() })
  const socket = await window.orivonIntegration.net.connect({ host: target.host, port: target.port })
  return { readable: socket.readable, writable: socket.writable }
})
