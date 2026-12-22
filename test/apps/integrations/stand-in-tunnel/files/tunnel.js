// A tunnel that carries nothing itself: every stream and datagram channel it is asked for goes to the spec's control server
// (test/support/stand-in-tunnel.ts), which decides what becomes of it, logs it and relays the bytes. CONTROL is filled in by the spec.
const CONTROL = __CONTROL__
const encode = (text) => new TextEncoder().encode(text)
const base64 = (bytes) => btoa(String.fromCharCode(...bytes))
const bytesOf = (text) => Uint8Array.from(atob(text), (each) => each.charCodeAt(0))
const join = (a, b) => { const both = new Uint8Array(a.length + b.length); both.set(a); both.set(b, a.length); return both }

/** Reads `reader` up to the next newline: the line, and what came after it. Null once the stream ends. */
async function line (reader, held) {
  let buffer = held
  for (;;) {
    const at = buffer.indexOf(10)
    if (at >= 0) return { text: new TextDecoder().decode(buffer.subarray(0, at)), rest: buffer.subarray(at + 1) }
    const { value, done } = await reader.read()
    if (done) return null
    buffer = join(buffer, value)
  }
}

async function control (header) {
  const socket = await window.orivonIntegration.net.connect(CONTROL)
  const writer = socket.writable.getWriter()
  await writer.write(encode(JSON.stringify(header) + '\n'))
  writer.releaseLock()
  const reader = socket.readable.getReader()
  const answer = await line(reader, new Uint8Array(0))
  if (answer === null || answer.text !== 'ok') {
    reader.cancel().catch(() => {})
    const code = answer === null ? 'unreachable' : answer.text.slice('err '.length)
    throw Object.assign(new Error('the stand-in tunnel refused'), { code })
  }
  return { socket, reader, rest: answer.rest }
}

async function open (target) {
  const { socket, reader, rest } = await control({ kind: 'tcp', host: target.host, port: target.port, isolation: target.isolation })
  const readable = new ReadableStream({
    start (controller) { if (rest.length > 0) controller.enqueue(rest) },
    async pull (controller) {
      const { value, done } = await reader.read()
      if (done) controller.close()
      else controller.enqueue(value)
    },
    cancel () { return reader.cancel() }
  })
  return { readable, writable: socket.writable }
}

async function datagrams (target) {
  const { socket, reader, rest } = await control({ kind: 'udp', isolation: target.isolation })
  const writer = socket.writable.getWriter()
  let held = rest
  const readable = new ReadableStream({
    async pull (controller) {
      const next = await line(reader, held)
      if (next === null) return controller.close()
      held = next.rest
      const datagram = JSON.parse(next.text)
      controller.enqueue({ data: bytesOf(datagram.data), address: datagram.address, port: datagram.port })
    },
    cancel () { return reader.cancel() }
  })
  const writable = new WritableStream({
    write: (datagram) => writer.write(encode(JSON.stringify({ data: base64(datagram.data), address: datagram.address, port: datagram.port }) + '\n')),
    close: () => writer.close()
  })
  return { readable, writable }
}

window.orivonIntegration.provideTunnel(open, datagrams)
