// A tunnel whose connections fail in the ways a developer's tunnel fails, chosen by the first label of the host it is asked to open.
// `lan` and `self` reach for an address no integration may connect to (a local network, this computer), `refuse` gives up with a code
// and words, `hostile` does the same with words that are not one clean line, `throw` fails with an error that has no code, and any
// other label connects to loopback on the port asked for, which the spec made a listener for (a stream that opens) or left closed.
window.__relayed = []

const refuse = (code, message) => Object.assign(new Error(message), { code })

window.orivonIntegration.provideTunnel(async (target) => {
  window.__relayed.push({ host: target.host, port: target.port, isolation: target.isolation })
  const upstream = async (host, port) => {
    const socket = await window.orivonIntegration.net.connect({ host, port })
    return { readable: socket.readable, writable: socket.writable }
  }
  switch (target.host.split('.')[0]) {
    case 'lan': return await upstream('192.168.1.20', 9443)
    case 'self': return await upstream('0.0.0.0', 9443)
    case 'refuse': throw refuse('unavailable', 'the exit is full')
    case 'hostile': throw refuse('unavailable', `line one\nline\u202e two ${'x'.repeat(300)}`)
    case 'throw': throw new Error('boom: relay.js line 12')
    default: return await upstream('127.0.0.1', target.port)
  }
})
