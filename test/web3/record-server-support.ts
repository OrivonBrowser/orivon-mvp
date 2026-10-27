// A static web server on this computer for a spec whose `.eth` name has a content.https or content.http record, with a log of every
// request that reaches it (method, path and all the headers), so a spec can say what the verifier did and did not send. Over TLS
// with a certificate from test/support/self-signed.ts, or plain. A DDOC declaration builder and a reader of the site info
// (which row loaded the page, and from where) sit beside it.
import { createServer as createHttpServer } from 'node:http'
import type { IncomingHttpHeaders, IncomingMessage, Server, ServerResponse } from 'node:http'
import { createServer as createHttpsServer } from 'node:https'
import type { AddressInfo } from 'node:net'
import type { ElectronApplication, Page } from 'playwright'
import { MANIFEST_PATH } from '../../src/broker/policy/canonical-path.js'
import { bundleTreeFromLeaves } from '../../src/broker/policy/bundle-hash.js'
import { DDOC_PATH } from '../../src/loader/ddoc-declaration.js'
import { leafOf } from '../../src/loader/leaf-hash.js'
import { waitFor } from '../support/smoke-helpers.mjs'

export interface RecordRequest {
  readonly method: string
  readonly path: string
  readonly headers: IncomingHttpHeaders
  /** The request came in as a protocol switch the server was asked to take. */
  readonly upgrade: boolean
}

export interface RecordFile {
  readonly body: string | Uint8Array
  readonly type?: string
  readonly headers?: Readonly<Record<string, string>>
}

export interface RecordServerOptions {
  /** By path; a bare string is HTML. A path not held is a 404. */
  readonly files: Readonly<Record<string, string | RecordFile>>
  /** Serve over TLS with this certificate; plain HTTP otherwise. */
  readonly tls?: { readonly cert: string, readonly key: string }
  /** Sent as `Set-Cookie` on every answer. */
  readonly cookie?: string
}

export interface RecordServer {
  /** The record value: `https://127.0.0.1:<port>/` (`http://` when plain). */
  readonly url: string
  readonly requests: RecordRequest[]
  /** Replaces or adds a file: a server that changes what it serves after the record was made. */
  set: (path: string, file: string | RecordFile) => void
  close: () => Promise<void>
}

const asFile = (file: string | RecordFile): RecordFile => typeof file === 'string' ? { body: file, type: 'text/html; charset=utf-8' } : file

const TYPES: Readonly<Record<string, string>> = { html: 'text/html; charset=utf-8', css: 'text/css', js: 'text/javascript', json: 'application/json', txt: 'text/plain', svg: 'image/svg+xml' }
const typeOf = (path: string): string => TYPES[path.split('.').pop() ?? ''] ?? 'application/octet-stream'

export async function startRecordServer (options: RecordServerOptions): Promise<RecordServer> {
  const files = new Map<string, RecordFile>(Object.entries(options.files).map(([path, file]) => [path, asFile(file)]))
  const requests: RecordRequest[] = []
  const handler = (req: IncomingMessage, res: ServerResponse): void => {
    const path = new URL(req.url ?? '/', 'http://record.invalid').pathname
    requests.push({ method: req.method ?? '', path, headers: req.headers, upgrade: false })
    const cookie = options.cookie === undefined ? {} : { 'set-cookie': options.cookie }
    const file = req.method === 'GET' || req.method === 'HEAD' ? files.get(path) : undefined
    if (file === undefined) {
      res.writeHead(req.method === 'GET' || req.method === 'HEAD' ? 404 : 405, { 'content-type': 'text/plain', ...cookie }).end('not here')
      return
    }
    const body = Buffer.from(file.body)
    res.writeHead(200, { 'content-type': file.type ?? typeOf(path), 'content-length': String(body.length), ...file.headers, ...cookie }).end(req.method === 'HEAD' ? undefined : body)
  }
  const server: Server = options.tls === undefined ? createHttpServer(handler) : createHttpsServer({ cert: options.tls.cert, key: options.tls.key }, handler)
  // A protocol switch is logged and refused, so a request that carries one is on record whichever way the server would have taken it.
  server.on('upgrade', (req, socket) => {
    requests.push({ method: req.method ?? '', path: new URL(req.url ?? '/', 'http://record.invalid').pathname, headers: req.headers, upgrade: true })
    socket.destroy()
  })
  server.on('tlsClientError', () => {})
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const port = (server.address() as AddressInfo).port
  return {
    url: `${options.tls === undefined ? 'http' : 'https'}://127.0.0.1:${String(port)}/`,
    requests,
    set: (path, file) => { files.set(path, asFile(file)) },
    close: async () => {
      server.closeAllConnections()
      await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
    }
  }
}

export interface DdocSite {
  /** The value of the name's content.ddoc record. */
  readonly bundleHash: string
  /** The files to serve: the pages and the declaration beside them. */
  readonly files: Record<string, string>
}

/**
 * `pages` with the declaration that anchors them. The manifest leaf every hash tree holds is declared but not served, so the site is a plain
 * website to the loader (a 404 at the manifest's path is "no app").
 */
export async function ddocSite (pages: Readonly<Record<string, string>>): Promise<DdocSite> {
  const encoder = new TextEncoder()
  const all = { [MANIFEST_PATH]: '{}', ...pages }
  const entries = await Promise.all(Object.entries(all).map(async ([path, text]) => {
    const bytes = encoder.encode(text)
    return { path, byteLength: bytes.length, leaf: await leafOf(path, bytes.length, [bytes]) }
  }))
  const bundleHash = (await bundleTreeFromLeaves(entries)).root
  const declaration = { bundleHash, leaves: Object.fromEntries(entries.map((entry) => [entry.path, entry.leaf])) }
  return { bundleHash, files: { ...pages, [DDOC_PATH]: JSON.stringify(declaration) } }
}

/** The text of the site info the address bar's shield opens, once it holds the row that loaded the page; the shield is clicked again to close it. */
export async function readSiteInfo (app: ElectronApplication, chrome: Page): Promise<string> {
  const popupOf = (): Page | undefined => app.windows().find((w) => w.url().includes('/site-info/'))
  await chrome.click('#web3-score-btn')
  if (!await waitFor(() => popupOf() !== undefined, 5_000)) throw new Error('the site info did not open')
  const popup = popupOf()!
  await waitFor(async () => (await popup.evaluate(() => document.body.innerText)).includes('Loaded from'), 8_000)
  const text = await popup.evaluate(() => document.body.innerText)
  await chrome.click('#web3-score-btn')
  await waitFor(() => popupOf() === undefined, 5_000)
  // Past the popover's reopen debounce, so the next click reads as a fresh open.
  await chrome.waitForTimeout(400)
  return text
}
