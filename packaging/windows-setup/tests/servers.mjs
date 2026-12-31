// The addresses the setup program asks, answered on this computer: a certificate authority made for the run, trusted by
// Windows while it lasts, and the names pointed here in the hosts file. For a throwaway Windows machine only.
import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:https'
import { join } from 'node:path'
import { createSecureContext } from 'node:tls'

const HOSTS_FILE = 'C:\\Windows\\System32\\drivers\\etc\\hosts'
export const LIMO = 'latest.orivon.eth.limo'
export const GITHUB = 'github.com'
export const GITHUB_FILES = 'files.github.example'
export const SITE = 'orivonstack.com'
const NAMES = [LIMO, GITHUB, GITHUB_FILES, SITE]

function certificate (dir) {
  const openssl = (...args) => execFileSync('openssl', args, { cwd: dir, stdio: 'pipe' })
  mkdirSync(dir, { recursive: true })
  openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'ca.key', '-out', 'ca.pem', '-days', '2', '-subj', '/CN=Orivon setup test')
  openssl('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'site.key', '-out', 'site.csr', '-subj', '/CN=setup-test')
  writeFileSync(join(dir, 'names.txt'), `subjectAltName=${NAMES.map((name) => `DNS:${name}`).join(',')}\n`)
  openssl('x509', '-req', '-in', 'site.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-out', 'site.pem', '-days', '2', '-extfile', 'names.txt')
  execFileSync('certutil', ['-addstore', '-f', 'Root', join(dir, 'ca.pem')], { stdio: 'pipe' })
  return { key: readFileSync(join(dir, 'site.key')), cert: readFileSync(join(dir, 'site.pem')) }
}

/** Starts answering for `names`. `rules` maps "host/path" to (request, response); `down` holds the names that refuse a connection,
 * and `away` cuts every connection there is and lets none in: no network. */
export async function startServers (dir, names = NAMES) {
  const pair = certificate(dir)
  const context = createSecureContext(pair)
  const state = { rules: new Map(), down: new Set(), away: false, asked: [] }
  const server = createServer({
    ...pair,
    SNICallback: (name, done) => { state.down.has(name) ? done(new Error('down')) : done(null, context) }
  }, (request, response) => {
    const at = `${request.headers.host}${request.url}`
    state.asked.push(`${at}${request.headers.range === undefined ? '' : ` ${request.headers.range}`}`)
    const rule = state.rules.get(at)
    if (rule === undefined) { response.writeHead(404); response.end('no such file'); return }
    rule(request, response)
  })
  server.on('tlsClientError', () => {})
  const sockets = new Set()
  server.on('connection', (socket) => {
    if (state.away) { socket.destroy(); return }
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  await new Promise((resolve) => server.listen(443, '127.0.0.1', resolve))
  const before = readFileSync(HOSTS_FILE, 'utf8')
  appendFileSync(HOSTS_FILE, `\r\n${names.map((name) => `127.0.0.1 ${name}`).join('\r\n')}\r\n`)
  execFileSync('ipconfig', ['/flushdns'], { stdio: 'pipe' })
  return {
    state,
    /** No network from now on, until `state.away` is false again. */
    leave () { state.away = true; for (const socket of sockets) socket.destroy() },
    stop () {
      writeFileSync(HOSTS_FILE, before)
      execFileSync('ipconfig', ['/flushdns'], { stdio: 'pipe' })
      server.closeAllConnections()
      server.close()
    }
  }
}

/** Serves `bytes`, parts included. Options break it: `ranges: false` ignores a part, `breakAt` ends the connection there,
 * `perSecond` slows it until `hurry` says true, `silent` never answers. */
export function file (bytes, { ranges = true, breakAt, perSecond, hurry = () => false, silent = false } = {}) {
  return (request, response) => {
    if (silent) return
    const asked = /^bytes=(\d+)-$/.exec(request.headers.range ?? '')
    const from = ranges && asked !== null ? Number(asked[1]) : 0
    const part = bytes.subarray(from)
    response.writeHead(from > 0 ? 206 : 200, {
      'content-type': 'application/octet-stream',
      'content-length': part.length,
      ...(from > 0 ? { 'content-range': `bytes ${from}-${bytes.length - 1}/${bytes.length}` } : {})
    })
    if (breakAt !== undefined && breakAt > from) {
      response.write(bytes.subarray(from, breakAt), () => setTimeout(() => response.destroy(), 300))
      return
    }
    if (perSecond === undefined) { response.end(part); return }
    let at = 0
    const timer = setInterval(() => {
      if (response.destroyed) { clearInterval(timer); return }
      if (hurry()) { clearInterval(timer); response.end(part.subarray(at)); return }
      response.write(part.subarray(at, at + perSecond))
      at += perSecond
      if (at >= part.length) { clearInterval(timer); response.end() }
    }, 1000)
  }
}

export const page = (text, status = 200, length = true) => (_request, response) => {
  response.writeHead(status, { 'content-type': 'text/html', ...(length ? { 'content-length': Buffer.byteLength(text) } : {}) })
  response.end(text)
}
export const redirect = (to) => (_request, response) => { response.writeHead(302, { location: to }); response.end() }
