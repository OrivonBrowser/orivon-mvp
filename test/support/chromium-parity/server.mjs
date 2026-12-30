// The https website the parity reference is recorded from and the spec is run against: it serves ./collect.js, keeps the
// headers of each request, and receives what the page read.
import { createServer } from 'node:https'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/** The name both browsers are told to resolve to this server, and everything else to nothing. */
export const PARITY_HOST = 'parity.example'
/** The system language both browsers run with: `navigator.languages` and `Accept-Language` come from it. */
export const PARITY_LANGUAGE_ENV = { LANGUAGE: 'en_GB:en', LANG: 'en_GB.UTF-8', LC_ALL: 'en_GB.UTF-8' }

const WORKER = `(async () => { await fetch('/from-worker'); postMessage({ userAgent: navigator.userAgent, brands: navigator.userAgentData.brands, languages: navigator.languages, names: Object.getOwnPropertyNames(self), navigator: Object.getOwnPropertyNames(WorkerNavigator.prototype) }) })()`
const PAGE = '<!doctype html><title>parity</title><body><script src="/collect.js"></script>'

/** Listens on loopback. `result` resolves with what the page read and the request headers, by path. */
export async function startParityServer ({ cert, key }) {
  const headers = {}
  let settle
  const result = new Promise((resolve) => { settle = resolve })
  const server = createServer({ cert, key }, (request, response) => {
    headers[request.url] ??= { ...request.headers }
    if (request.url === '/result') {
      const parts = []
      request.on('data', (part) => { parts.push(part) })
      request.on('end', () => { response.end('ok'); settle({ ...JSON.parse(Buffer.concat(parts).toString('utf8')), headers }) })
      return
    }
    const script = request.url === '/collect.js' || request.url === '/worker.js'
    response.setHeader('content-type', script ? 'text/javascript' : 'text/html; charset=utf-8')
    if (request.url === '/collect.js') response.end(readFileSync(fileURLToPath(new URL('./collect.js', import.meta.url))))
    else response.end(request.url === '/worker.js' ? WORKER : request.url === '/' ? PAGE : '<!doctype html>')
  })
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const { port } = server.address()
  return {
    result,
    /** The switches that send a browser here and nowhere else. */
    args: (spki) => [`--host-resolver-rules=MAP ${PARITY_HOST} 127.0.0.1:${port}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`, `--ignore-certificate-errors-spki-list=${spki}`, '--lang=en-GB'],
    address: `https://${PARITY_HOST}/`,
    close: async () => { await new Promise((resolve) => { server.close(resolve); server.closeAllConnections() }) }
  }
}
