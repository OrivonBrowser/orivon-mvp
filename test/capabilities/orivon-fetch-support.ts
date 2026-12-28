// What the specs of `orivon.fetch` share: the calls a page makes (each runs in the calling page, so each closes over nothing), the
// document a tab shows for an address, and the fixture websites the transport spec reads. The websites are named hosts the browser maps
// to this computer, served over TLS, with a record of every request that reached them.
import { mkdtempSync, rmSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createServer } from 'node:https'
import type { IncomingHttpHeaders, IncomingMessage, Server, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { answerQuestion, waitQuestion } from '../support/question-support.js'
import { installedOutcomes } from '../integrations/protocol-support.js'
import { startInstall } from '../integrations/install-seam-support.js'
import { selfSigned } from '../support/self-signed.js'
import { tabViews, waitFor } from '../support/smoke-helpers.mjs'

/** What a read came to in the page: the answer's parts and the hash of every byte of its body, or the error that ended it. */
export interface Read {
  readonly ok: boolean
  readonly name?: string | undefined
  readonly code?: string | undefined
  readonly platformCode?: string | null
  readonly message?: string | undefined
  readonly status?: number
  readonly statusText?: string
  readonly url?: string
  readonly redirected?: boolean
  readonly checked?: boolean
  readonly type?: string
  readonly hasBody?: boolean
  readonly headers?: Record<string, string>
  readonly bytes?: number
  readonly sha256?: string
  readonly text?: string
  readonly bodyError?: { readonly name?: string | undefined, readonly code?: string | undefined }
}

/**
 * `orivon.fetch(input, init)` from the calling page, and, when `wantBody`, every byte of the body read to its end, its length, its sha-256 and its first
 * 300 characters. An error is returned as its name, code and `platformCode`, never thrown. Runs in the page.
 */
export async function readAddress (input: string, init: { method?: string, headers?: { range?: string } } | null, wantBody: boolean): Promise<Read> {
  const orivon = (window as unknown as { orivon: { fetch: (input: string, init?: object) => Promise<Response & { checked: boolean }> } }).orivon
  let response: Response & { checked: boolean }
  try {
    response = await orivon.fetch(input, init ?? undefined)
  } catch (error) {
    const failure = error as { name?: string, code?: string, platformCode?: string, message?: string }
    return { ok: false, name: failure?.name, code: failure?.code, platformCode: failure?.platformCode ?? null, message: failure?.message }
  }
  const headers: Record<string, string> = {}
  response.headers.forEach((value, key) => { headers[key] = value })
  const read: Record<string, unknown> = {
    ok: true,
    status: response.status,
    statusText: response.statusText,
    url: response.url,
    redirected: response.redirected,
    checked: response.checked,
    type: response.type,
    hasBody: response.body !== null,
    headers
  }
  if (wantBody && response.body !== null) {
    try {
      const reader = response.body.getReader()
      const chunks: Uint8Array[] = []
      let total = 0
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        chunks.push(value)
        total += value.length
      }
      const all = new Uint8Array(total)
      let at = 0
      for (const chunk of chunks) { all.set(chunk, at); at += chunk.length }
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', all))
      read['bytes'] = total
      read['sha256'] = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
      read['text'] = new TextDecoder().decode(all.subarray(0, 300))
    } catch (error) {
      const failure = error as { name?: string, code?: string }
      read['bodyError'] = { name: failure?.name, code: failure?.code }
    }
  }
  return read as unknown as Read
}

/** Asks the person for the `fetch` grant from the page: whether it was given. Runs in the page. */
export async function requestFetchGrant (): Promise<boolean> {
  const orivon = (window as unknown as { orivon: { app: { requestGrant: (request: { capability: string }) => Promise<boolean> } } }).orivon
  return await orivon.app.requestGrant({ capability: 'fetch' })
}

/** A read aborted `afterMs` after it was started, before its head: how it ended and how long it took. Runs in the page. */
export async function abortBeforeHead (input: string, afterMs: number): Promise<{ ok: boolean, code?: string | undefined, name?: string | undefined, platformCode?: string | null, ms: number }> {
  const orivon = (window as unknown as { orivon: { fetch: (input: string, init?: object) => Promise<Response> } }).orivon
  const controller = new AbortController()
  const started = performance.now()
  setTimeout(() => { controller.abort() }, afterMs)
  try {
    await orivon.fetch(input, { signal: controller.signal })
    return { ok: true, ms: performance.now() - started }
  } catch (error) {
    const failure = error as { name?: string, code?: string, platformCode?: string }
    return { ok: false, code: failure?.code, name: failure?.name, platformCode: failure?.platformCode ?? null, ms: performance.now() - started }
  }
}

/** A read aborted once `afterBytes` of its body were taken: the head's status, what the stream ended with, and how many bytes were taken. Runs in the page. */
export async function abortMidBody (input: string, afterBytes: number): Promise<{ status: number, taken: number, ended: 'clean' | 'error', code?: string | undefined, name?: string | undefined }> {
  const orivon = (window as unknown as { orivon: { fetch: (input: string, init?: object) => Promise<Response> } }).orivon
  const controller = new AbortController()
  const response = await orivon.fetch(input, { signal: controller.signal })
  const reader = (response.body as ReadableStream<Uint8Array>).getReader()
  let taken = 0
  while (taken < afterBytes) {
    const { done, value } = await reader.read()
    if (done) return { status: response.status, taken, ended: 'clean' }
    taken += value.length
  }
  controller.abort()
  try {
    for (;;) {
      const { done } = await reader.read()
      if (done) return { status: response.status, taken, ended: 'clean' }
    }
  } catch (error) {
    const failure = error as { name?: string, code?: string }
    return { status: response.status, taken, ended: 'error', code: failure?.code, name: failure?.name }
  }
}

/**
 * `count` reads of `base + index` started at once, none awaited, then one more: what the one more came to, and how each of the first ended once all were aborted.
 * The address of each must be one the server holds open. Runs in the page.
 */
export async function overTheLimit (base: string, count: number): Promise<{ extra: string, settled: string[] }> {
  const orivon = (window as unknown as { orivon: { fetch: (input: string, init?: object) => Promise<Response> } }).orivon
  const controllers: AbortController[] = []
  const pending: Array<Promise<string>> = []
  for (let index = 0; index < count; index += 1) {
    const controller = new AbortController()
    controllers.push(controller)
    pending.push(orivon.fetch(`${base}${String(index)}`, { signal: controller.signal }).then(() => 'head', (error: { code?: string }) => error?.code ?? 'error'))
  }
  await new Promise<void>((resolve) => { setTimeout(resolve, 1500) })
  let extra = 'head'
  try {
    await orivon.fetch(`${base}extra`)
  } catch (error) {
    extra = (error as { code?: string })?.code ?? 'error'
  }
  for (const controller of controllers) controller.abort()
  return { extra, settled: await Promise.all(pending) }
}

/** What a page's own `fetch` of `input` came to: the page is not the address's origin and the address allows no other. Runs in the page. */
export async function pageOwnFetch (input: string): Promise<{ ok: boolean, name?: string | undefined }> {
  try {
    const response = await fetch(input)
    await response.arrayBuffer()
    return { ok: true }
  } catch (error) {
    return { ok: false, name: (error as { name?: string })?.name }
  }
}

/** The document a tab loaded: its status, its length and sha-256, and the word the browser put on whether it loaded the bytes checked. */
export interface TabDocument { status: number, bytes: number, sha256: string, loadedUnder: string | null, href: string, error?: string | undefined }

/**
 * Types `address` into the address bar, waits for the tab to show an address that holds `shown`, and loads that document
 * again to read what the browser answered the tab: the page's own fetch of its address is not the tab's load, and a page
 * that was loaded checked may not read itself.
 */
export async function readTab (app: ElectronApplication, chrome: Page, address: string, shown: string): Promise<TabDocument | undefined> {
  await clickAddressBarRetrying(chrome, address)
  const view = (): Page | undefined => (tabViews(app, chrome) as Page[]).find((candidate) => candidate.url().includes(shown))
  if (!await waitFor(() => view() !== undefined, 60_000)) return undefined
  const opened = view() as Page
  await opened.waitForLoadState('load')
  try {
    const response = await opened.reload({ waitUntil: 'load', timeout: 60_000 })
    if (response === null) return { status: 0, bytes: 0, sha256: '', loadedUnder: null, href: opened.url(), error: 'the reload had no response' }
    const body = await response.body()
    return { status: response.status(), bytes: body.length, sha256: createHash('sha256').update(body).digest('hex'), loadedUnder: response.headers()['x-orivon-loaded-under'] ?? null, href: opened.url(), ...(response.status() >= 400 ? { error: body.toString('utf8').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').slice(0, 400) } : {}) }
  } catch (error) {
    return { status: 0, bytes: 0, sha256: '', loadedUnder: null, href: opened.url(), error: error instanceof Error ? error.message : String(error) }
  }
}

/** The letter the generated bodies of the fixtures hold at place `index`. */
const letterAt = (index: number): number => 97 + (index % 26)

/** The sha-256, in hex, of the generated body from `from` up to (not including) `to`. */
export function lettersSha256 (from: number, to: number): string {
  return createHash('sha256').update(Uint8Array.from({ length: Math.max(0, to - from) }, (_, offset) => letterAt(from + offset))).digest('hex')
}

export const HOST_A = 'fetch-a.test'
export const HOST_B = 'fetch-b.test'
export const HOST_INSIDE = 'fetch-inside.test'
export const HOST_REBIND = 'fetch-rebind.test'
export const BIG_BYTES = 3 * 1024 * 1024
export const STREAM_BYTES = 1536 * 1024
/** What `/paced` writes: a chunk of this many bytes every `PACED_EVERY_MS`, the first at once. */
export const PACED_CHUNK = 4 * 1024
export const PACED_EVERY_MS = 100
const FIXTURE_HOSTS = [HOST_A, HOST_B, HOST_INSIDE, HOST_REBIND]
/** The names the address check is told are public, and the one it is told leads inside; the rebinding one is public to the check and leads to this computer for the connection. */
export const PUBLIC_HOSTS: readonly string[] = [HOST_A, HOST_B]
export const MAPPED_HOSTS: readonly string[] = FIXTURE_HOSTS

/** What a fixture website was asked: the name in the `Host` header (without the port), the method, the path and all the headers. */
export interface Hit {
  readonly host: string
  readonly method: string
  readonly path: string
  readonly headers: IncomingHttpHeaders
}

/** What the held-open and endless answers saw: how many were begun, how many the browser ended, and how much an endless one wrote. */
export interface Holds {
  served: number
  closed: number
  bytes: number
}

/** What the answers of `/paced` with one `tag` saw: how many were begun, how many were written to their last chunk, how many the browser ended before it, and how many bytes were written. */
export interface Paced {
  served: number
  finished: number
  closed: number
  bytes: number
}

export interface FetchServer {
  readonly port: number
  readonly spki: string
  readonly hits: Hit[]
  /** The record of the `/paced` answers of `tag`, the same object for as long as the server runs. */
  paced: (tag: string) => Paced
  /** Lets the `/paced` answers of `tag` that were asked to hold (`hold=1`) write on after their first chunk. */
  release: (tag: string) => void
  /** The answers of `/hang`, which never send a head. */
  readonly hung: Holds
  /** The answers of `/endless`, which send a head and then bytes for as long as the browser takes them. */
  readonly endless: Holds
  /** `https://<host>:<port><path>`. */
  url: (host: string, path: string) => string
  close: () => Promise<void>
}

/** The `range` of a request for a body of `total` bytes: its first and last place, or undefined when it is none the server holds. */
function rangeOf (header: string | undefined, total: number): { first: number, last: number } | undefined {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? '')
  if (match === null || (match[1] === '' && match[2] === '')) return undefined
  if (match[1] === '') return { first: Math.max(0, total - Number(match[2])), last: total - 1 }
  const first = Number(match[1])
  return first >= total ? undefined : { first, last: Math.min(total - 1, match[2] === '' ? total - 1 : Number(match[2])) }
}

/** Starts the fixture websites: every name above is served by the one listener, told apart by the `Host` header. */
export async function startFetchServer (): Promise<FetchServer> {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-test-fetch-'))
  const tls = selfSigned(dir, FIXTURE_HOSTS)
  rmSync(dir, { recursive: true, force: true })
  const hits: Hit[] = []
  const hung: Holds = { served: 0, closed: 0, bytes: 0 }
  const endless: Holds = { served: 0, closed: 0, bytes: 0 }
  const pacedByTag = new Map<string, Paced>()
  const pacedOf = (tag: string): Paced => {
    const known = pacedByTag.get(tag)
    if (known !== undefined) return known
    const made: Paced = { served: 0, finished: 0, closed: 0, bytes: 0 }
    pacedByTag.set(tag, made)
    return made
  }
  const waiting = new Map<string, Array<() => void>>()
  let port = 0
  const handler = (req: IncomingMessage, res: ServerResponse): void => {
    const host = (req.headers.host ?? '').replace(/:\d+$/, '')
    const url = new URL(req.url ?? '/', 'https://fixture.invalid')
    const path = url.pathname
    hits.push({ host, method: req.method ?? '', path: `${path}${url.search}`, headers: req.headers })
    const send = (status: number, type: string, body: string | Uint8Array, headers: Record<string, string> = {}): void => { res.writeHead(status, { 'content-type': type, ...headers }).end(body) }
    const chain = /^\/chain\/(\d+)$/.exec(path)
    if (chain !== null) {
      const left = Number(chain[1])
      if (left === 0) send(200, 'text/plain; charset=utf-8', 'the end of the chain')
      else send(302, 'text/plain', 'moved', { location: `/chain/${String(left - 1)}` })
      return
    }
    switch (path) {
      case '/echo': {
        const h = req.headers
        send(200, 'application/json', JSON.stringify({ method: req.method, cookie: h.cookie ?? null, origin: h.origin ?? null, referer: h.referer ?? null, authorization: h.authorization ?? null, range: h.range ?? null, search: url.search }), { 'set-cookie': 'fromserver=1; Path=/; Secure; SameSite=None' })
        return
      }
      case '/gone': send(404, 'text/plain; charset=utf-8', 'the server\'s own not-found page'); return
      case '/old': send(301, 'text/plain', 'moved', { location: '/echo?from=old' }); return
      case '/to-b': send(302, 'text/plain', 'moved', { location: `https://${HOST_B}:${String(port)}/landed` }); return
      case '/landed': send(200, 'text/plain; charset=utf-8', 'landed on the other website'); return
      case '/to-inside': send(302, 'text/plain', 'moved', { location: `https://${HOST_INSIDE}:${String(port)}/secret` }); return
      case '/to-loopback': send(302, 'text/plain', 'moved', { location: `https://127.0.0.1:${String(port)}/secret` }); return
      case '/to-unserved': send(302, 'text/plain', 'moved', { location: 'nosuch://somewhere/' }); return
      case '/secret': send(200, 'text/plain; charset=utf-8', 'the secret behind this computer\'s address'); return
      case '/big': {
        const range = rangeOf(req.headers.range, BIG_BYTES)
        const first = range?.first ?? 0
        const last = range?.last ?? BIG_BYTES - 1
        const headers: Record<string, string> = { 'content-type': 'application/octet-stream', 'accept-ranges': 'bytes', 'content-length': String(last - first + 1) }
        if (range !== undefined) headers['content-range'] = `bytes ${String(first)}-${String(last)}/${String(BIG_BYTES)}`
        res.writeHead(range === undefined ? 200 : 206, headers)
        if (req.method === 'HEAD') { res.end(); return }
        res.end(Buffer.from(Uint8Array.from({ length: last - first + 1 }, (_, offset) => letterAt(first + offset))))
        return
      }
      case '/stream': {
        // No length is said: the body ends when the server ends it.
        res.writeHead(200, { 'content-type': 'application/octet-stream' })
        let written = 0
        const pump = (): void => {
          while (written < STREAM_BYTES) {
            const size = Math.min(64 * 1024, STREAM_BYTES - written)
            const chunk = Buffer.from(Uint8Array.from({ length: size }, (_, offset) => letterAt(written + offset)))
            written += size
            if (!res.write(chunk)) { res.once('drain', pump); return }
          }
          res.end()
        }
        pump()
        return
      }
      case '/hang':
        // Never answers: the head does not arrive until the browser gives the request up.
        hung.served += 1
        res.on('close', () => { hung.closed += 1 })
        return
      case '/endless': {
        res.writeHead(200, { 'content-type': 'application/octet-stream' })
        endless.served += 1
        const chunk = Buffer.alloc(16 * 1024, 'e')
        let open = true
        const pump = (): void => {
          while (open) {
            endless.bytes += chunk.length
            if (!res.write(chunk)) { res.once('drain', pump); return }
          }
        }
        res.on('close', () => { open = false; endless.closed += 1 })
        pump()
        return
      }
      case '/paced': {
        // `chunks` chunks of PACED_CHUNK bytes, one every `every` ms, the first at once, and no length said: the body ends when the server ends it. `hold=1` writes the
        // first chunk and waits for `release(tag)`. The record of `tag` says how each answer ended.
        const tag = url.searchParams.get('tag') ?? ''
        const total = Number(url.searchParams.get('chunks') ?? '1') * PACED_CHUNK
        const every = Number(url.searchParams.get('every') ?? String(PACED_EVERY_MS))
        const record = pacedOf(tag)
        record.served += 1
        res.writeHead(200, { 'content-type': 'application/octet-stream' })
        let written = 0
        let timer: ReturnType<typeof setInterval> | undefined
        const stop = (): void => { if (timer !== undefined) clearInterval(timer); timer = undefined }
        const step = (): void => {
          res.write(Buffer.from(Uint8Array.from({ length: PACED_CHUNK }, (_, offset) => letterAt(written + offset))))
          written += PACED_CHUNK
          record.bytes += PACED_CHUNK
          if (written >= total) { stop(); res.end() }
        }
        const go = (): void => { timer ??= setInterval(step, every) }
        step()
        if (written < total) {
          if (url.searchParams.get('hold') === '1') waiting.set(tag, [...(waiting.get(tag) ?? []), go])
          else go()
        }
        res.on('close', () => {
          stop()
          waiting.set(tag, (waiting.get(tag) ?? []).filter((release) => release !== go))
          if (res.writableFinished) record.finished += 1
          else record.closed += 1
        })
        return
      }
      default: send(404, 'text/plain; charset=utf-8', 'not here')
    }
  }
  const server: Server = createServer({ cert: tls.cert, key: tls.key }, handler)
  server.on('tlsClientError', () => {})
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  port = (server.address() as AddressInfo).port
  return {
    port,
    spki: tls.spki,
    hits,
    paced: pacedOf,
    release: (tag) => { for (const go of waiting.get(tag) ?? []) go(); waiting.delete(tag) },
    hung,
    endless,
    url: (host, path) => `https://${host}:${String(port)}${path}`,
    close: async () => { await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() }) }
  }
}

/** Tells the address check which names are public fixtures, which port beside 443 a read may name, which name is a rebinding one and which lead inside. */
export async function nameFixtures (app: ElectronApplication, port: number): Promise<void> {
  await app.evaluate((_electron, [names, ports, rebinding, inside]) => {
    const hook = (globalThis as unknown as { __orivonDevWebFetch?: { fixtures: (names: readonly string[], ports: readonly string[], rebinding: readonly string[], inside: readonly string[]) => void } }).__orivonDevWebFetch
    if (hook === undefined) throw new Error('the fixture websites seam is not in this build (npm run test:e2e builds with ORIVON_ENABLE_DEV_GRANT=1)')
    hook.fixtures(names, ports, rebinding, inside)
  }, [[...PUBLIC_HOSTS], [String(port)], [HOST_REBIND], [HOST_INSIDE]] as const)
}

/** Adds the site at `origin` as an integration, answering the install's one question, and waits for the `count`th install to end. */
export async function installSite (app: ElectronApplication, origin: string, count: number): Promise<void> {
  await startInstall(app, origin)
  await waitQuestion(app, 90_000)
  await answerQuestion(app, 'Add to browser')
  expect(await waitFor(async () => (await installedOutcomes(app)).length === count, 90_000)).toBe(true)
}

/** Puts a cookie for `url` in the session websites are loaded in, as a site the person visited earlier would have. */
export async function setCookie (app: ElectronApplication, url: string, name: string): Promise<void> {
  await app.evaluate(async ({ session }, [target, cookieName]) => {
    await session.defaultSession.cookies.set({ url: target as string, name: cookieName as string, value: '1', secure: true, sameSite: 'no_restriction' })
  }, [url, name] as const)
}

/** The names of the cookies the session websites are loaded in holds for `url`. */
export async function cookieNames (app: ElectronApplication, url: string): Promise<string[]> {
  return await app.evaluate(async ({ session }, target) => (await session.defaultSession.cookies.get({ url: target })).map((cookie) => cookie.name), url)
}

/** The resolver switch a launch needs for every fixture name to lead to this computer. */
export const MAP_FIXTURE_HOSTS = `--host-resolver-rules=${MAPPED_HOSTS.map((host) => `MAP ${host} 127.0.0.1`).join(', ')}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`
