// A forward proxy that wants a username and password, for the specs of a computer behind one: it carries what is signed in
// right to the servers a spec names, refuses the rest with 407, and keeps every sign-in it was sent.
import { createServer, request as httpRequest } from 'node:http'
import { connect } from 'node:net'
import type { AddressInfo, Socket } from 'node:net'

export interface SignInProxy {
  readonly port: number
  /** What it was asked for, in order, with how each was signed in: `none`, `right` or `wrong`. */
  readonly seen: Array<{ readonly what: string, readonly signedIn: 'none' | 'right' | 'wrong' }>
  /** Every `Proxy-Authorization` value it was sent. */
  readonly authorizations: string[]
  /** Carries plain-http requests and tunnels for `host` to a server on this computer. */
  readonly carry: (host: string, port: number) => void
  readonly close: () => Promise<void>
}

export interface Login { readonly username: string, readonly password: string }

export const basicOf = ({ username, password }: Login): string => `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`

export async function startSignInProxy (login: Login, realm: string): Promise<SignInProxy> {
  const seen: SignInProxy['seen'] = []
  const authorizations: string[] = []
  const hosts = new Map<string, number>()
  const sockets = new Set<Socket>()
  const challenge = `Basic realm="${realm}"`
  const judge = (what: string, authorization: string | undefined): boolean => {
    if (authorization !== undefined) authorizations.push(authorization)
    const signedIn = authorization === undefined ? 'none' : authorization === basicOf(login) ? 'right' : 'wrong'
    seen.push({ what, signedIn })
    return signedIn === 'right'
  }
  const server = createServer((request, response) => {
    if (!judge(`${request.method ?? ''} ${request.url ?? ''}`, request.headers['proxy-authorization'])) {
      response.writeHead(407, { 'proxy-authenticate': challenge, 'content-type': 'text/plain' }).end('sign in first')
      return
    }
    const url = new URL(request.url ?? '/', 'http://nowhere.test')
    const port = hosts.get(url.hostname)
    if (port === undefined) { response.writeHead(502).end(); return }
    const { 'proxy-authorization': _login, 'proxy-connection': _keep, ...headers } = request.headers
    const far = httpRequest({ host: '127.0.0.1', port, path: `${url.pathname}${url.search}`, method: request.method, headers }, (answer) => {
      response.writeHead(answer.statusCode ?? 502, answer.headers)
      answer.pipe(response)
    })
    far.on('error', () => { response.destroy() })
    request.pipe(far)
  })
  server.on('connection', (socket) => { sockets.add(socket); socket.on('close', () => { sockets.delete(socket) }) })
  server.on('connect', (request, client: Socket) => {
    client.on('error', () => { client.destroy() })
    const target = request.url ?? ''
    if (!judge(`CONNECT ${target}`, request.headers['proxy-authorization'])) {
      client.end(`HTTP/1.1 407 Proxy Authentication Required\r\nproxy-authenticate: ${challenge}\r\ncontent-length: 0\r\nconnection: close\r\n\r\n`)
      return
    }
    const port = hosts.get(target.replace(/:\d+$/, ''))
    if (port === undefined) { client.end('HTTP/1.1 502 Bad Gateway\r\nconnection: close\r\n\r\n'); return }
    const far = connect(port, '127.0.0.1', () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      far.pipe(client)
      client.pipe(far)
    })
    far.on('error', () => { client.destroy() })
    client.on('close', () => { far.destroy() })
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return {
    port: (server.address() as AddressInfo).port,
    seen,
    authorizations,
    carry: (host, port) => { hosts.set(host, port) },
    close: async () => {
      for (const socket of sockets) socket.destroy()
      await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
    }
  }
}
