// A company's proxy: it opens a connection only for somebody signed in to Windows (NTLM), and asks on every new connection.
// It hands out the challenge and takes any answer to it, since what is tested is that Windows answers.
import { createServer } from 'node:http'
import { connect } from 'node:net'

function challenge () {
  const target = Buffer.from('TEST', 'utf16le')
  const pair = (id, value) => { const head = Buffer.alloc(4); head.writeUInt16LE(id, 0); head.writeUInt16LE(value.length, 2); return Buffer.concat([head, value]) }
  const info = Buffer.concat([pair(2, target), pair(1, target), pair(0, Buffer.alloc(0))])
  const head = Buffer.alloc(56)
  head.write('NTLMSSP\0', 0, 'latin1')
  head.writeUInt32LE(2, 8)
  head.writeUInt16LE(target.length, 12); head.writeUInt16LE(target.length, 14); head.writeUInt32LE(56, 16)
  // Unicode, target name, NTLM, always sign, domain target, extended security, target info, version, 128 and 56 bit.
  head.writeUInt32LE((0x00000001 | 0x00000004 | 0x00000200 | 0x00008000 | 0x00010000 | 0x00080000 | 0x00800000 | 0x02000000 | 0x20000000 | 0x80000000) >>> 0, 20)
  Buffer.from('0123456789abcdef', 'hex').copy(head, 24)
  head.writeUInt16LE(info.length, 40); head.writeUInt16LE(info.length, 42); head.writeUInt32LE(56 + target.length, 44)
  Buffer.from([10, 0, 0x61, 0x4a, 0, 0, 0, 15]).copy(head, 48)
  return Buffer.concat([head, target, info]).toString('base64')
}

export async function startProxy () {
  const found = { signedIn: 0, seen: [] }
  const server = createServer()
  const sockets = new Set()
  server.on('connection', (socket) => { sockets.add(socket); socket.on('error', () => {}); socket.on('close', () => sockets.delete(socket)) })
  server.keepAliveTimeout = 60_000
  server.on('connect', (request, socket) => {
    const said = /^NTLM (.+)$/.exec(request.headers['proxy-authorization'] ?? '')
    const kind = said === null ? 0 : Buffer.from(said[1], 'base64').readUInt32LE(8)
    found.seen.push(`${request.url}: ${['nobody', 'hello', '', 'answer'][kind]}`)
    if (kind !== 3) {
      socket.write(`HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: NTLM${kind === 1 ? ` ${challenge()}` : ''}\r\nContent-Length: 0\r\nProxy-Connection: Keep-Alive\r\nConnection: Keep-Alive\r\n\r\n`)
      // Node lets go of a socket after CONNECT; it is read as a new request on the same connection, as NTLM needs.
      server.emit('connection', socket)
      return
    }
    found.signedIn++
    const onward = connect(443, '127.0.0.1', () => { socket.write('HTTP/1.1 200 Connection established\r\n\r\n'); onward.pipe(socket); socket.pipe(onward) })
    onward.on('error', () => socket.destroy())
    socket.on('error', () => onward.destroy())
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return Object.assign(found, { port: server.address().port, stop () { for (const socket of sockets) socket.destroy(); server.close() } })
}
