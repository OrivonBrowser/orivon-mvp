/**
 * The proxy of the eth canary's proxy rows (eth-canary-proxy.mjs starts it outside the row's namespace): HTTP with
 * CONNECT, SOCKS5, and the server of a proxy script that names the HTTP one. Each thing it is asked for is a line of
 * JSON in `log`, with what it answered.
 *
 *   node scripts/ci/eth-canary-proxy-server.mjs '<config as JSON>'
 */
import { appendFileSync } from 'node:fs'
import { createServer as createHttp, request as httpRequest } from 'node:http'
import { connect, createServer as createTcp } from 'node:net'
import { isInvokedDirectly } from '../lib/cli.mjs'

/** The one login an `auth` proxy takes, which the live spec types into the sheet that asks for it. */
export const SIGN_IN = 'canary:canary'
const LOGIN = `Basic ${Buffer.from(SIGN_IN).toString('base64')}`

export const scriptText = (host, port) => `function FindProxyForURL (url, host) { return "PROXY ${host}:${port}" }\n`

const listening = (server, port, host) => new Promise((done, fail) => {
  server.once('error', fail)
  server.listen(port, host, () => done(server.address().port))
})

/**
 * @param {{ listen: string, port: number, socksPort: number, scriptPort: number, connectPorts?: number[], auth?: boolean, log: string }} config
 *   `connectPorts` are the only ports CONNECT and SOCKS5 open; every port without it.
 */
export async function startProxy ({ listen, port, socksPort, scriptPort, connectPorts, auth = false, log }) {
  const say = (entry) => appendFileSync(log, `${JSON.stringify(entry)}\n`)
  const allowed = (to) => connectPorts === undefined || connectPorts.includes(to)
  const sockets = new Set()
  const keep = (socket) => {
    sockets.add(socket)
    socket.on('error', () => socket.destroy())
    socket.once('close', () => sockets.delete(socket))
    return socket
  }

  /** Opens the far side and joins the two, saying how it went. */
  function join (via, host, to, client, { head, opened, failed }) {
    const far = keep(connect({ host, port: to }))
    const fail = (why) => { say({ via, host, port: to, said: 'failed', why }); failed(); far.destroy() }
    const early = (error) => fail(error.code ?? error.message)
    far.once('error', early)
    far.setTimeout(30_000, () => fail('timed out'))
    far.once('connect', () => {
      far.off('error', early)
      far.setTimeout(0)
      say({ via, host, port: to, said: 'opened' })
      opened()
      if (head !== undefined && head.length > 0) far.write(head)
      client.pipe(far).pipe(client)
    })
    client.once('close', () => far.destroy())
    // Ended, not destroyed: a refusal written just before must still arrive.
    far.once('close', () => client.end())
  }

  const http = createHttp((request, response) => {
    let url
    try { url = new URL(request.url) } catch { response.writeHead(400).end(); return }
    const to = Number(url.port || 80)
    const entry = { via: 'http', host: url.hostname, port: to }
    if (auth && request.headers['proxy-authorization'] !== LOGIN) {
      say({ ...entry, said: 'password' })
      response.writeHead(407, { 'proxy-authenticate': 'Basic realm="canary"' }).end()
      return
    }
    const { 'proxy-authorization': _login, 'proxy-connection': _keep, ...headers } = request.headers
    const far = httpRequest({ host: url.hostname, port: to, path: `${url.pathname}${url.search}`, method: request.method, headers }, (answer) => {
      say({ ...entry, said: 'opened' })
      response.writeHead(answer.statusCode, answer.headers)
      answer.pipe(response)
    })
    far.once('error', (error) => { say({ ...entry, said: 'failed', why: error.code ?? error.message }); if (!response.headersSent) response.writeHead(502); response.end() })
    request.pipe(far)
  })
  http.on('connection', keep)
  http.on('connect', (request, client, head) => {
    const at = request.url.lastIndexOf(':')
    const host = request.url.slice(0, at).replace(/^\[|\]$/g, '')
    const to = Number(request.url.slice(at + 1))
    const answer = (status, extra = '') => client.end(`HTTP/1.1 ${status}\r\n${extra}Content-Length: 0\r\n\r\n`)
    client.on('error', () => client.destroy())
    if (auth && request.headers['proxy-authorization'] !== LOGIN) {
      say({ via: 'connect', host, port: to, said: 'password' })
      answer('407 Proxy Authentication Required', 'Proxy-Authenticate: Basic realm="canary"\r\n')
    } else if (!allowed(to)) {
      say({ via: 'connect', host, port: to, said: 'refused' })
      answer('403 Forbidden')
    } else {
      join('connect', host, to, client, { head, opened: () => client.write('HTTP/1.1 200 Connection established\r\n\r\n'), failed: () => answer('502 Bad Gateway') })
    }
  })

  const socks = createTcp((client) => {
    keep(client)
    let held = Buffer.alloc(0)
    let greeted = false
    const reply = (code) => Buffer.from([5, code, 0, 1, 0, 0, 0, 0, 0, 0])
    const read = (chunk) => {
      held = Buffer.concat([held, chunk])
      if (!greeted) {
        if (held.length < 2 || held.length < 2 + held[1]) return
        if (held[0] !== 5) { client.destroy(); return }
        greeted = true
        held = held.subarray(2 + held[1])
        client.write(Buffer.from([5, 0]))
      }
      const asked = socksRequest(held)
      if (asked === undefined) return
      client.off('data', read)
      client.pause()
      const { command, host, port: to, rest } = asked
      if (command !== 1 || !allowed(to)) {
        say({ via: 'socks', host, port: to, said: 'refused' })
        client.end(reply(command !== 1 ? 7 : 2))
        return
      }
      join('socks', host, to, client, { head: rest, opened: () => client.write(reply(0)), failed: () => client.end(reply(5)) })
    }
    client.on('data', read)
  })

  const script = createHttp((request, response) => {
    say({ via: 'script', host: listen, port: scriptPort, said: 'served', path: request.url })
    response.writeHead(200, { 'content-type': 'application/x-ns-proxy-autoconfig' }).end(scriptText(listen, ports.port))
  })
  script.on('connection', keep)

  const ports = {}
  ports.port = await listening(http, port, listen)
  ports.socksPort = await listening(socks, socksPort, listen)
  ports.scriptPort = await listening(script, scriptPort, listen)
  return {
    ...ports,
    stop: () => {
      for (const socket of sockets) socket.destroy()
      for (const server of [http, socks, script]) server.close()
    }
  }
}

/** A SOCKS5 request once all of it has arrived, with what followed it; `undefined` while it has not. */
export function socksRequest (held) {
  if (held.length < 5) return undefined
  const [, command, , type] = held
  const length = type === 1 ? 4 : type === 4 ? 16 : held[4] + 1
  if (held.length < 4 + length + 2) return undefined
  const address = held.subarray(4, 4 + length)
  const host = type === 1
    ? address.join('.')
    : type === 4
      ? Array.from({ length: 8 }, (_, at) => address.readUInt16BE(at * 2).toString(16)).join(':')
      : address.subarray(1).toString('latin1')
  return { command, host, port: held.readUInt16BE(4 + length), rest: held.subarray(4 + length + 2) }
}

if (isInvokedDirectly(import.meta.url)) {
  await startProxy(JSON.parse(process.argv[2]))
  console.log('listening')
}
