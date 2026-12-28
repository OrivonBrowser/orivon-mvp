// What the specs of publishing through a Swarm node of the person's own share: a stand-in for a Bee API that keeps what it is given the way a real node
// does (a folder as a manifest of chunks a reader can verify, a feed's manifest, the single-owner chunk of an update), records every request with its
// headers, and can be put in restricted mode, so the spec can see what reached it and under which token. A second stand-in answers as something that is
// not a Bee node at all.
import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { createServer as createSecureServer } from 'node:https'
import type { AddressInfo } from 'node:net'
import type { ElectronApplication, Page } from 'playwright'
import { keccak_256 as keccak } from '@noble/hashes/sha3.js'
import { bytesToHex } from 'viem'
import { buildFeedManifest, buildSite } from '../apps/swarm-gateway/encode.mjs'
import { openSwarmPage } from '../../src/packages/swarm/e2e/swarm-node-page.test-helpers.js'
import { answerQuestion, readQuestion, waitQuestion } from '../support/question-support.js'
import type { ListedBatch, Recorded } from './swarm-publish-support.js'
import { ROOMY } from './swarm-publish-support.js'

/** The batch the person's node lists: not the one the browser's own node lists, so a spec can tell which node an upload was stamped by. */
export const OWN_BATCH = '5e'.repeat(32)
export const OWN_TOKEN = 'tok-9f2c7a1e5b3d'

export interface OwnBee {
  readonly origin: string
  readonly port: number
  readonly seen: Recorded[]
  /** Every chunk the node holds, by address: those of folders and feed manifests, and the single-owner chunks of updates. */
  readonly chunks: Map<string, Uint8Array>
  /** The folders uploaded, by the reference the node answered: path to bytes. */
  readonly folders: Map<string, Record<string, Uint8Array>>
  batches: ListedBatch[]
  /** The bearer token every request must carry; none when the node is not in restricted mode. */
  token: string | undefined
  /** Whether the node says it is ready. */
  ready: boolean
  /** When set, the reference an upload is answered with, whatever was sent: a node that holds something other than what it was given. */
  lie: string | undefined
  posts: (prefix: string) => Recorded[]
  gets: (prefix: string) => Recorded[]
  readonly close: () => Promise<void>
}

const hexOf = (bytes: Uint8Array): string => bytesToHex(bytes).slice(2)

async function bodyOf (request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks)
}

/** The files of a tar archive as bytes, by path. */
export function bytesOfTar (archive: Uint8Array): Record<string, Uint8Array> {
  const files: Record<string, Uint8Array> = {}
  const text = (from: number, to: number, at: number): string => Buffer.from(archive.subarray(at + from, at + to)).toString('utf8').replace(/\0.*$/s, '')
  let at = 0
  while (at + 512 <= archive.length && !archive.subarray(at, at + 512).every((byte) => byte === 0)) {
    const size = parseInt(text(124, 136, at), 8)
    const prefix = text(345, 500, at)
    const name = text(0, 100, at)
    files[prefix === '' ? name : `${prefix}/${name}`] = archive.slice(at + 512, at + 512 + size)
    at += 512 + Math.ceil(size / 512) * 512
  }
  return files
}

/** Listens on a port of the system's choosing: on 127.0.0.1 alone, or, for `everywhere`, on every interface (IPv6 and IPv4 where the system has both, IPv4 alone where it has no IPv6). */
export async function listenOn (server: Server, everywhere = false): Promise<number> {
  const bind = async (host: string): Promise<void> => { await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, host, resolve) }) }
  if (!everywhere) await bind('127.0.0.1')
  else await bind('::').catch(async () => { await bind('0.0.0.0') })
  return (server.address() as AddressInfo).port
}
const listen = async (server: Server): Promise<number> => await listenOn(server)

const close = async (server: Server): Promise<void> => { await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() }) }

/** What a node over TLS answers with: the certificate for the names it is reached by. */
export interface BeeTls { readonly cert: string, readonly key: string }

export async function startOwnBee (options: { readonly token?: string, readonly tls?: BeeTls, readonly cacheable?: boolean, readonly everywhere?: boolean } = {}): Promise<OwnBee> {
  const seen: Recorded[] = []
  const chunks = new Map<string, Uint8Array>()
  const folders = new Map<string, Record<string, Uint8Array>>()
  const bee = { origin: '', port: 0, seen, chunks, folders, batches: [{ ...ROOMY }], token: options.token, ready: true, lie: undefined } as { -readonly [K in keyof OwnBee]: OwnBee[K] }
  const handle = (request: IncomingMessage, response: ServerResponse): void => {
    void (async () => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1')
      const method = request.method ?? 'GET'
      const body = await bodyOf(request)
      seen.push({ method, path: url.pathname, query: url.searchParams, headers: request.headers, body })
      const json = (status: number, value: unknown): void => { response.writeHead(status, { 'content-type': 'application/json', ...(options.cacheable === true ? { 'cache-control': 'public, max-age=3600' } : {}) }).end(JSON.stringify(value)) }
      if (bee.token !== undefined && request.headers.authorization !== `Bearer ${bee.token}`) return json(401, { code: 401, message: 'Unauthorized' })
      const [, route, first, second] = url.pathname.split('/')
      if (method === 'GET' && route === 'health') {
        json(200, { status: 'ok', version: '2.5.0-5ffd6e3d', apiVersion: '7.2.0' })
      } else if (method === 'GET' && route === 'readiness') {
        json(bee.ready ? 200 : 400, { status: bee.ready ? 'ok' : 'nok' })
      } else if (method === 'GET' && route === 'stamps') {
        json(200, { stamps: bee.batches.map((each) => ({ batchID: OWN_BATCH, bucketDepth: 16, ...each })) })
      } else if (method === 'POST' && route === 'bzz') {
        const files = bytesOfTar(body)
        const reference = bee.lie ?? buildSite(files, chunks) as string
        folders.set(reference, files)
        json(201, { reference })
      } else if (method === 'POST' && route === 'feeds' && first !== undefined && second !== undefined) {
        json(201, { reference: buildFeedManifest({ owner: first, topic: second }, chunks) as string })
      } else if (method === 'POST' && route === 'soc' && first !== undefined && second !== undefined) {
        const id = Buffer.from(second, 'hex')
        const address = hexOf(keccak(Buffer.concat([id, Buffer.from(first, 'hex')])))
        chunks.set(address, Buffer.concat([id, Buffer.from(url.searchParams.get('sig') ?? '', 'hex'), body]))
        json(201, { reference: address })
      } else if (method === 'GET' && route === 'chunks' && first !== undefined) {
        const found = chunks.get(first)
        if (found === undefined) json(404, { message: 'not found' })
        else response.writeHead(200, { 'content-type': 'application/octet-stream' }).end(Buffer.from(found))
      } else {
        json(404, { message: 'not found' })
      }
    })()
  }
  const server: Server = options.tls === undefined ? createServer(handle) : createSecureServer(options.tls, handle)
  server.on('tlsClientError', () => {})
  bee.port = await listenOn(server, options.everywhere === true)
  bee.origin = `${options.tls === undefined ? 'http' : 'https'}://127.0.0.1:${String(bee.port)}`
  bee.posts = (prefix) => seen.filter((each) => each.method === 'POST' && each.path.startsWith(prefix))
  bee.gets = (prefix) => seen.filter((each) => each.method === 'GET' && each.path.startsWith(prefix))
  bee.close = async () => { await close(server) }
  return bee as OwnBee
}

export interface Impostor {
  readonly origin: string
  readonly seen: string[]
  /** The `authorization` header of each request it saw, in order: undefined where the request carried none. */
  readonly authorizations: Array<string | undefined>
  readonly close: () => Promise<void>
}

/** A server that answers every request with a page of html: something at the address, but not a Bee node. */
export async function startImpostor (): Promise<Impostor> {
  const seen: string[] = []
  const authorizations: Array<string | undefined> = []
  const server = createServer((request, response) => {
    seen.push(`${request.method ?? ''} ${request.url ?? ''}`)
    authorizations.push(request.headers.authorization)
    response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>router</title><body>Welcome to your router</body>')
  })
  const port = await listen(server)
  return { origin: `http://127.0.0.1:${String(port)}`, seen, authorizations, close: async () => { await close(server) } }
}

/** How long the row of the node the person named is waited for, in all, and in each try. The package page asks the browser once what the Swarm node's page holds, and the page, which starts with the browser, has told nothing until it has run. */
const ROW_DRAWN_MS = 60_000
const ROW_TRY_MS = 5_000

/** Opens the Swarm package's own page, drawn over its package page, and waits until the row of the node the person named is drawn, opening the page again while the Swarm node's page has not reported yet. */
export async function openOwnNodeRow (shell: ElectronApplication, chrome: Page): Promise<Page> {
  const settings = await openSwarmPage(shell, chrome)
  for (let waited = 0; ; waited += ROW_TRY_MS) {
    try {
      await settings.waitForSelector('#own-node-state', { timeout: ROW_TRY_MS })
      return settings
    } catch (error) {
      if (waited + ROW_TRY_MS >= ROW_DRAWN_MS) throw error
      await settings.reload()
    }
  }
}

/**
 * Types an address and a token into the Settings row, presses Check and keep, waits for the answer and returns its words: the message under the buttons, or,
 * when the check kept the node and the message would only repeat the state line, the state line. The end of the check is the button coming back after it
 * was seen asking, so a node already kept (whose state line does not change) is waited for as well.
 */
export async function nameNode (settings: Page, address: string, token = ''): Promise<string> {
  await settings.locator('#own-node-address').fill(address)
  await settings.locator('#own-node-token').fill(token)
  await settings.evaluate(() => {
    const mine = window as unknown as { __ownNodeAsking?: { asked: boolean, watch: MutationObserver } }
    mine.__ownNodeAsking?.watch.disconnect()
    const asking = { asked: false, watch: new MutationObserver(() => { if (document.querySelector('#own-node-check')?.textContent === 'Asking…') asking.asked = true }) }
    asking.watch.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true })
    mine.__ownNodeAsking = asking
  })
  await settings.locator('#own-node-check').click()
  await settings.waitForFunction(() => (window as unknown as { __ownNodeAsking?: { asked: boolean } }).__ownNodeAsking?.asked === true && document.querySelector('#own-node-check')?.textContent === 'Check and keep')
  const message = settings.locator('#own-node-message')
  return (await ((await message.count()) > 0 ? message : settings.locator('#own-node-state')).first().textContent()) ?? ''
}

/** Presses the button that chooses which node publishes and waits until it is the pressed one. */
export async function choose (settings: Page, which: 'builtin' | 'own'): Promise<void> {
  await settings.locator(`#own-node-use-${which}`).click()
  await settings.waitForFunction((id) => document.querySelector(id)?.getAttribute('aria-pressed') === 'true', `#own-node-use-${which}`)
}

/**
 * `nameNode` for an address the page has not been allowed to dial yet: the first request to it raises the question the browser puts at use (the Swarm node's declaration says it may ask), which is read and
 * answered with `label` while the check waits. Returns what the question said and the words the check ended with. An address already allowed asks nothing: use `nameNode`.
 */
export async function nameNodeAsking (shell: ElectronApplication, settings: Page, address: string, token = '', label: 'Allow' | 'Deny' = 'Allow'): Promise<{ readonly words: string, readonly said: Awaited<ReturnType<typeof readQuestion>> }> {
  const naming = nameNode(settings, address, token)
  const said = await readQuestion(await waitQuestion(shell))
  await answerQuestion(shell, label)
  return { words: await naming, said }
}
