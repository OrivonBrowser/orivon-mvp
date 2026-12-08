// The servers and the reads the Helios package's specs of Gnosis Chain's servers share: a loopback execution server and a beacon server that carry a key in their path and record what they are asked,
// a listener that counts the connections made to the names of Orivon's servers, the log and the bug report as the specs read them, and one read of the chain from a page that holds the code.
import { createServer as createHttpServer } from 'node:http'
import type { Server as HttpServer, ServerResponse } from 'node:http'
import { createServer } from 'node:net'
import type { Server } from 'node:net'
import { statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import manifest from '../../../../resources/gnosis-light-client/gnosis-light-client.json'
import { profileDirOf } from '../../../../test/support/launch-electron.mjs'
import { findChrome, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { pageCall } from '../../../../test/app-behaviours/app-behaviour-support.js'
import { runCommand } from '../../../../test/support/auth-support.js'
import { openSite } from '../../../../test/integrations/code-support.js'
import type { AppServer } from '../../../../test/integrations/code-support.js'

/** The key the person's servers carry in their path: it must show nowhere. */
export const KEY = 'FAKE-KEY-0123456789abcdef'
export const MASK = '••••'
export const CODE = 'GNOSIS_NET_0_1'
/** The folder the client's files are in, and whether it holds the files this build pins (sizes only: the browser checks the hashes). */
export const BUILD_DIR = process.env['ORIVON_GNOSIS_LIGHT_CLIENT_DIR'] ?? join(process.cwd(), 'resources', 'gnosis-light-client')
export const hasBuild = manifest.files.every((file) => { try { return statSync(join(BUILD_DIR, file.name)).size === file.bytes } catch { return false } })
/** Ports other tests and the ports checkout's server hold on this machine. */
const HELD_PORTS = new Set([8875, 8876, 8885])

export interface Fixture { readonly server: HttpServer, readonly port: number, readonly address: string, readonly paths: string[], readonly methods: string[] }

/** A loopback server on a port nothing else holds, answering through `answer` and recording each request's path and JSON-RPC method (empty when its body has none). */
async function startFixture (route: string, answer: (method: string, id: unknown, response: ServerResponse) => void): Promise<Fixture> {
  const paths: string[] = []
  const methods: string[] = []
  for (let attempt = 0; attempt < 10; attempt++) {
    const server = createHttpServer((request, response) => {
      paths.push(request.url ?? '')
      const chunks: Buffer[] = []
      request.on('data', (chunk: Buffer) => { chunks.push(chunk) })
      request.on('end', () => {
        let call: { id?: unknown, method?: unknown } = {}
        try { call = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof call } catch { /* a body that is not JSON is answered below */ }
        const method = typeof call.method === 'string' ? call.method : ''
        methods.push(method)
        answer(method, call.id ?? 1, response)
      })
    })
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
    const port = (server.address() as { port: number }).port
    if (!HELD_PORTS.has(port)) return { server, port, address: `http://127.0.0.1:${String(port)}${route}${KEY}`, paths, methods }
    await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
  }
  throw new Error('no free loopback port outside the ones other servers hold')
}

/** A Gnosis Chain execution server that says it is chain 100 and answers every other call with 401. */
export const startExecutionFixture = async (): Promise<Fixture> => await startFixture('/v3/', (method, id, response) => {
  if (method === 'eth_chainId') response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result: '0x64' }))
  else response.writeHead(401, { 'content-type': 'application/json' }).end('{"error":"unauthorized"}')
})

/** A beacon server that answers every request with 401, so it never gives the client a checkpoint. */
export const startBeaconFixture = async (): Promise<Fixture> => await startFixture('/beacon/', (_method, _id, response) => {
  response.writeHead(401, { 'content-type': 'application/json' }).end('{"error":"unauthorized"}')
})

/** A listener on loopback that counts each connection made to it and closes it at once: a name pointed at it is reached only by a request that was made. */
export async function startCounter (): Promise<{ readonly server: Server, readonly port: number, readonly connections: string[] }> {
  const connections: string[] = []
  const server = createServer((socket) => { connections.push(socket.remoteAddress ?? ''); socket.destroy() })
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  return { server, port: (server.address() as { port: number }).port, connections }
}

export const hostsOf = (urls: readonly string[]): string[] => [...new Set(urls.map((url) => new URL(url).hostname))]

export async function closeServer (server: HttpServer | Server): Promise<void> {
  await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
}

/** The browser's log, as the bug report would send it. */
export async function logText (app: ElectronApplication): Promise<string> {
  const profile = profileDirOf(app)
  return profile === undefined ? '' : await readFile(join(profile, 'diagnostics', 'logs', 'current.log'), 'utf8').catch(() => '')
}

/** What the bug report page previews it will send, after the person described a problem. */
export async function reportPreview (app: ElectronApplication, what: string): Promise<string> {
  await findChrome(app).evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('report.open') })
  let page: Page | undefined
  await waitFor(() => { page = app.windows().find((w) => w.url().startsWith('orivon://report') && !w.isClosed()); return page !== undefined })
  if (page === undefined) throw new Error('the report page did not open')
  await page.waitForSelector('#report-what')
  await page.fill('#report-what', what)
  let preview = ''
  await waitFor(async () => { preview = (await page?.locator('#report-preview').textContent()) ?? ''; return preview.length > 0 }, 20_000)
  return preview
}

/**
 * Starts one read of the chain from a page that holds the code, opened in a tab of its own so that it is the tab in front (a page in a tab behind another is not run), and says how the read
 * stood after five seconds. The read starts the light client, which fails to start against a server that gives no checkpoint, so the page's call is left to end on its own. The site is kept in `sites`, which the spec closes.
 */
export async function readChain (app: ElectronApplication, chrome: Page, sites: AppServer[]): Promise<string> {
  await runCommand(chrome, 'tab.new')
  const { site, view } = await openSite(app, chrome, `gnosis-servers-${String(sites.length)}`, [{ code: CODE, groups: ['read', 'broadcast'] }])
  sites.push(site)
  return await pageCall(site, view, async (code: string) => {
    type Handle = Record<string, () => Promise<unknown>>
    const orivon = (window as unknown as { orivon: { use: (code: string) => Promise<Handle | null> } }).orivon
    const handle = await orivon.use(code)
    if (handle === null) return 'the page was given no handle'
    const read = handle['blockNumber']
    if (read === undefined) return 'the handle has no blockNumber'
    const call = read().then((value) => `answered ${JSON.stringify(value)}`, (error: { code?: string, message?: string }) => `rejected ${error.code ?? ''} ${error.message ?? ''}`)
    return await Promise.race([call, new Promise<string>((resolve) => { setTimeout(() => { resolve('still waiting') }, 5000) })])
  }, CODE)
}
