// What the specs of WEB_FETCH_0_1 share: fixture websites served over TLS on this computer under names the browser maps to it, with a record of every
// request that reaches them (the host asked for, the path and all the headers); a launch of the shell over the site of
// test/apps/integrations/page-reader/ with its standard and its page installed; and the integration's read of a page as a spec sees it.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer as createProxyServer } from 'node:http'
import { createServer } from 'node:https'
import type { IncomingHttpHeaders, IncomingMessage, Server, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import type { RecordedRead } from '../../src/main/standards/web-fetch/fetch-record.js'
import type { AppServer } from '../app-behaviours/app-behaviour-support.js'
import { closeElectron } from '../support/launch-electron.mjs'
import { selfSigned } from '../support/self-signed.js'
import { findChrome, HERMETIC_RESOLVER } from '../support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import { carryContent, launchWithoutDesktop } from '../web3/system-proxy-support.js'
import type { LoggingProxy } from '../web3/system-proxy-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { FETCH_CODE, READ_CODE, READER_SITE, pageReaderBundle } from '../apps/integrations/page-reader/site.mjs'
import { seam } from './install-seam-support.js'
import { openSite } from './code-support.js'
import { callCode } from './use-support.js'

export { FETCH_CODE, READ_CODE }

export const ORIGIN = `https://${READER_SITE}`
export const READER = integrationPrincipal(ORIGIN, 'reader') ?? ''
export const READER_NAME = 'Page reader'
/**
 * The names the fixture server answers to. A, B and C are fixture websites; INSIDE is a name the browser maps to this computer that the spec does not name a
 * fixture, so the address check sees where it leads; REBIND is a name the address check is told is public and the browser maps to this computer, as a name
 * whose answer changed after the check would be: the connection is the one that shows where it leads.
 */
export const HOST_A = 'pages-a.test'
export const HOST_B = 'pages-b.test'
export const HOST_C = 'pages-c.test'
export const HOST_INSIDE = 'inside.test'
export const HOST_REBIND = 'rebind.test'
const FIXTURE_HOSTS = [HOST_A, HOST_B, HOST_C]
const MAPPED_HOSTS = [...FIXTURE_HOSTS, HOST_INSIDE, HOST_REBIND]
export const LEAKED_WORDS = 'secret from the local service'

/** What the fixture server was asked: the name in the `Host` header (without the port), the path, and all the headers. */
export interface Hit {
  readonly host: string
  readonly path: string
  readonly headers: IncomingHttpHeaders
}

/** The endless page of `/leak`: how many answers were begun, how many of them the browser ended, and how much was written to them. */
export interface Leak {
  served: number
  closed: number
  bytes: number
}

export interface PageServer {
  readonly port: number
  readonly hits: Hit[]
  readonly leak: Leak
  /** `https://<host>:<port><path>`. */
  url: (host: string, path: string) => string
  close: () => Promise<void>
  readonly spki: string
}

const ARTICLE = '<!doctype html><html><head><title>The article</title><style>.hidden{display:none}</style><script>window.leak = "script text"</script></head><body><h1>Article heading</h1><p>Body of the article.</p><p hidden>Hidden from the reader.</p><a href="/next">next page</a></body></html>'
export const ARTICLE_WORDS = ['Article heading', 'Body of the article.']
export const BIG_BYTES = 3 * 1024 * 1024

/**
 * A page inside every bound of a read taken one at a time (under 1,000,000 characters, 198 elements deep, under 5,000 children of one), whose nested
 * quotes would make the library write some 90 times its size: the words around the quotes are what a reader of the cut page can tell it by.
 */
export const NESTED_START = 'Start of the nested page.'
export const NESTED_END = 'End of the nested page.'
export function nestedPage (): string {
  const chain = '<blockquote>'.repeat(198) + '<p>x</p>'.repeat(4_999) + '</blockquote>'.repeat(198)
  return `<!doctype html><html><head><title>Nested</title></head><body><p>${NESTED_START}</p>${chain.repeat(Math.ceil(900_000 / chain.length))}<p>${NESTED_END}</p></body></html>`
}

/** Starts the fixture websites: every name above is served by the one listener, told apart by the `Host` header. */
export async function startPageServer (): Promise<PageServer> {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-test-web-fetch-'))
  const tls = selfSigned(dir, MAPPED_HOSTS)
  rmSync(dir, { recursive: true, force: true })
  const hits: Hit[] = []
  const leak: Leak = { served: 0, closed: 0, bytes: 0 }
  let port = 0
  const handler = (req: IncomingMessage, res: ServerResponse): void => {
    const host = (req.headers.host ?? '').replace(/:\d+$/, '')
    const path = req.url ?? '/'
    hits.push({ host, path, headers: req.headers })
    const send = (status: number, type: string, body: string | Uint8Array, headers: Record<string, string> = {}): void => { res.writeHead(status, { 'content-type': type, ...headers }).end(body) }
    switch (path.split('?')[0]) {
      case '/article': send(200, 'text/html; charset=utf-8', ARTICLE, { 'set-cookie': 'fixture=1; Path=/' }); return
      case '/nested': send(200, 'text/html; charset=utf-8', nestedPage()); return
      case '/plain': send(200, 'text/plain; charset=utf-8', 'Plain text page.\r\nSecond line.'); return
      case '/to-b': send(302, 'text/plain', 'moved', { location: `https://${HOST_B}:${String(port)}/landed` }); return
      case '/landed': send(200, 'text/plain; charset=utf-8', 'Landed on the other website.'); return
      case '/to-self': send(301, 'text/plain', 'moved', { location: '/article' }); return
      case '/to-loopback': send(302, 'text/plain', 'moved', { location: `https://127.0.0.1:${String(port)}/secret` }); return
      case '/to-inside': send(302, 'text/plain', 'moved', { location: `https://${HOST_INSIDE}:${String(port)}/secret` }); return
      case '/secret': send(200, 'text/plain', 'the secret behind the loopback address'); return
      case '/big': send(200, 'text/plain; charset=utf-8', Buffer.alloc(BIG_BYTES, 'z')); return
      case '/leak': {
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })
        leak.served += 1
        const chunk = Buffer.alloc(16 * 1024, `${LEAKED_WORDS} `)
        let open = true
        const pump = (): void => {
          while (open) {
            leak.bytes += chunk.length
            if (!res.write(chunk)) { res.once('drain', pump); return }
          }
        }
        res.on('close', () => { open = false; leak.closed += 1 })
        pump()
        return
      }
      case '/image': send(200, 'image/png', new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])); return
      default: send(404, 'text/plain', 'not here')
    }
  }
  const server: Server = createServer({ cert: tls.cert, key: tls.key }, handler)
  server.on('tlsClientError', () => {})
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  port = (server.address() as AddressInfo).port
  return {
    port,
    hits,
    leak,
    spki: tls.spki,
    url: (host, path) => `https://${host}:${String(port)}${path}`,
    close: async () => { await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() }) }
  }
}

/** A proxy on this computer that refuses everything and writes down what it was asked for: the target of a `CONNECT`, which is how an https page is asked for, or the address of a plain request. */
export interface ProxyFixture {
  readonly port: number
  readonly seen: string[]
  close: () => Promise<void>
}

export async function startProxy (): Promise<ProxyFixture> {
  const seen: string[] = []
  const server = createProxyServer((req, res) => { seen.push(req.url ?? ''); res.writeHead(502).end() })
  server.on('connect', (req, socket) => { seen.push(req.url ?? ''); socket.end('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n') })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return {
    port: (server.address() as AddressInfo).port,
    seen,
    close: async () => { await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() }) }
  }
}

/** Points the default session at the proxy on `port` for every address, or back at none; resolves with the proxy the session then has for `url`. */
export async function pointSessionAt (app: ElectronApplication, port: number | undefined, url: string): Promise<string> {
  return await app.evaluate(async ({ session }, [proxyPort, address]) => {
    await session.defaultSession.setProxy(proxyPort === undefined ? { mode: 'direct' } : { mode: 'fixed_servers', proxyRules: `http://127.0.0.1:${String(proxyPort)}` })
    return await session.defaultSession.resolveProxy(address as string)
  }, [port, url] as const)
}

/** Opens or closes the road through a proxy on this computer, as the constant that opens it does. */
export async function openProxyRoad (app: ElectronApplication, open: boolean): Promise<void> {
  await app.evaluate((_electron, state) => {
    const hook = (globalThis as unknown as { __orivonDevWebFetch?: { openProxyRoad: (open: boolean) => void } }).__orivonDevWebFetch
    if (hook === undefined) throw new Error('the page reader seam is not in this build (npm run test:e2e builds with ORIVON_ENABLE_DEV_GRANT=1)')
    hook.openProxyRoad(state)
  }, open)
}

/** What the integration reported of one read: the answer of `fetchText`, or the code of the error that ended the call. */
export interface Read {
  readonly value: { readonly url: string, readonly status: number, readonly contentType: string, readonly text: string, readonly truncated: boolean, readonly trust: string } | null
  readonly error: string | null
}

export interface ReaderRun {
  readonly rig: Rig
  readonly app: ElectronApplication
  readonly chrome: Page
  readonly pages: PageServer
  /** A site of its own, open in the active tab and granted the reader's code. */
  readonly consumer: { readonly site: AppServer, readonly view: Page }
  /** The integration's `read` of `url`, started and not waited for: the question that opens is the spec's to answer. */
  read: (url: string) => Promise<Read>
  /** `holds`: the names of the functions the integration was given. */
  holds: () => Promise<string[] | null>
  /** The reads the page reader recorded, oldest first. */
  record: () => Promise<readonly RecordedRead[]>
  answers: () => Promise<{ readonly allowed: number, readonly unreadable: number, readonly blocked: boolean, readonly refusedAll: number }>
  /** The file the Allows are kept in, as text, or undefined while there is none. */
  answersFile: () => string | undefined
  close: () => Promise<void>
}

async function reading<T> (app: ElectronApplication, method: 'reads' | 'answers'): Promise<T> {
  return await app.evaluate((_electron, name) => {
    const hook = (globalThis as unknown as { __orivonDevWebFetch?: Record<string, () => unknown> }).__orivonDevWebFetch
    if (hook === undefined) throw new Error('the page reader seam is not in this build (npm run test:e2e builds with ORIVON_ENABLE_DEV_GRANT=1)')
    return hook[name as string]!()
  }, method) as T
}

/** What a launch of the reader changes from the ordinary one: a computer whose settings carry a proxy, names the computer's own resolver cannot find. */
export interface ReaderOptions {
  /** The page server, when the spec started it first to tell a proxy where it is. It is closed with the run. */
  readonly pages?: PageServer
  /** The proxy of the computer's settings, which then carries the reads of the reader's own site: they go through it like any connection of an integration. */
  readonly proxy?: Pick<LoggingProxy, 'tunnelTo'>
  /** The environment of the launch beyond the fixtures (a desktop's proxy settings, the address of a DNS server for the name relay). */
  readonly env?: Record<string, string>
  /** The resolver switch of the launch; by default every fixture name is mapped to this computer. */
  readonly resolver?: string
  /** Keys, as `--ignore-certificate-errors-spki-list` names them, of certificates the launch trusts beside the page server's. */
  readonly trusts?: readonly string[]
  /** Launches with this process's own desktop and proxy variables out of the environment, so only `env` says what the computer's proxy is. */
  readonly withoutDesktop?: boolean
}

/** Launches the shell over the fixture websites, installs the page reader, starts its host and opens a site that can call it. */
export async function launchReader (options: ReaderOptions = {}): Promise<ReaderRun> {
  const pages = options.pages ?? await startPageServer()
  const rig = await startRig({ v1: await withDeclaredTree(pageReaderBundle()) }, {})
  if (options.proxy !== undefined) carryContent(options.proxy, rig.gateway)
  let app: ElectronApplication | undefined
  try {
    const rules = options.resolver ?? `--host-resolver-rules=${MAPPED_HOSTS.map((host) => `MAP ${host} 127.0.0.1`).join(', ')}, ${HERMETIC_RESOLVER.replace('--host-resolver-rules=', '')}`
    const launch = async (): Promise<ElectronApplication> => await launchPhase(rig, { names: { [READER_SITE]: 'v1' }, owners: ownedByPublisher(READER_SITE), env: options.env ?? {}, args: [rules, `--ignore-certificate-errors-spki-list=${[pages.spki, ...(options.trusts ?? [])].join(',')}`] })
    app = options.withoutDesktop === true ? await launchWithoutDesktop(launch) : await launch()
    const standard = await seam<{ outcome: string }>(app, 'install', `${ORIGIN}/`, ['read-standard'])
    const reader = await seam<{ outcome: string, refusals?: unknown }>(app, 'install', `${ORIGIN}/`, ['reader'])
    if (standard.outcome !== 'installed' || reader.outcome !== 'installed') throw new Error(`the site was not installed: ${JSON.stringify([standard, reader])}`)
    const started = await seam<{ ok: boolean, reason?: string, detail?: string }>(app, 'start', READER)
    if (!started.ok) throw new Error(`the host of the reader did not start: ${JSON.stringify(started)}`)
    await app.evaluate((_electron, [names, port, rebinding]) => {
      const hook = (globalThis as unknown as { __orivonDevWebFetch?: { fixtures: (names: string[], ports: string[], rebinding: string[]) => void } }).__orivonDevWebFetch
      if (hook === undefined) throw new Error('the page reader seam is not in this build (npm run test:e2e builds with ORIVON_ENABLE_DEV_GRANT=1)')
      hook.fixtures(names as string[], [port as string], [...(rebinding as readonly string[])])
    }, [FIXTURE_HOSTS, String(pages.port), [HOST_REBIND]] as const)
    const chrome = findChrome(app)
    const consumer = await openSite(app, chrome, 'page-consumer', [{ code: READ_CODE, groups: ['read'] }])
    return running(app, chrome, rig, pages, consumer)
  } catch (error) {
    if (app !== undefined) await closeElectron(app)
    await rig.close()
    await pages.close()
    throw error
  }
}

function running (app: ElectronApplication, chrome: Page, rig: Rig, pages: PageServer, consumer: { site: AppServer, view: Page }): ReaderRun {
  const parse = (outcome: Awaited<ReturnType<typeof callCode>>): unknown => {
    if (!('value' in outcome)) throw new Error(`the reader did not answer: ${outcome.error}`)
    return JSON.parse(outcome.value as string)
  }
  return {
    rig,
    app,
    chrome,
    pages,
    consumer,
    read: async (url) => parse(await callCode(consumer.site, consumer.view, READ_CODE, 'read', [url])) as Read,
    holds: async () => parse(await callCode(consumer.site, consumer.view, READ_CODE, 'holds', [])) as string[] | null,
    record: async () => await reading<readonly RecordedRead[]>(app, 'reads'),
    answers: async () => await reading(app, 'answers'),
    answersFile: () => {
      try {
        return readFileSync(join(profileOf(app), 'web-fetch-answers.json'), 'utf8')
      } catch {
        return undefined
      }
    },
    close: async () => {
      await closeElectron(app)
      await consumer.site.close()
      await rig.close()
      await pages.close()
    }
  }
}
