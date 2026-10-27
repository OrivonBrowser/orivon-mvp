import { describe, expect, it } from 'vitest'
import { MANIFEST_PATH } from '../../../broker/policy/canonical-path.js'
import { bundleTreeFromLeaves } from '../../../broker/policy/bundle-hash.js'
import { DDOC_PATH } from '../../../loader/ddoc-declaration.js'
import { leafOf } from '../../../loader/leaf-hash.js'
import { ResolutionError } from '../../resolution/records.js'
import type { NameRecord } from '../../resolution/records.js'
import type { GatheredFile, MountedSite } from '../../resolution/providers.js'
import { MAX_SOURCE_MESSAGE } from '../protocol.js'
import { createRecordSource, loopbackAllowed } from '../record-source.js'
import type { RecordSourceLimits, RecordTransport } from '../record-source.js'
import type { DirectFetch } from '../direct-fetch.js'
import type { WebFetch } from '../egress.js'

const ENCODER = new TextEncoder()
const bytesOf = (text: string): Uint8Array => ENCODER.encode(text)
const textOf = async (file: GatheredFile): Promise<string> => {
  const parts: Uint8Array[] = []
  for await (const chunk of file.body) parts.push(chunk)
  return Buffer.concat(parts).toString('utf8')
}

type Reply = Response | ((url: string, init: RequestInit | undefined) => Response)
interface Call { readonly url: string, readonly init: RequestInit | undefined }

/** A web server that answers by URL; a URL it does not hold is a 404. */
function server (answers: Record<string, Reply>): WebFetch & { calls: Call[] } {
  const calls: Call[] = []
  const fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    calls.push({ url, init })
    const answer = answers[url]
    if (answer === undefined) return new Response('missing', { status: 404 })
    if (typeof answer === 'function') return answer(url, init)
    // A fresh Response each time: cancelling a clone's body would wait for the original's.
    return new Response(await answer.clone().arrayBuffer(), { status: answer.status, headers: answer.headers })
  }
  return Object.assign(fetch, { calls })
}

const NO_DIRECT: DirectFetch = async () => { throw new Error('directFetch must not be called') }
const DNS = { 'site.example': ['93.184.216.34'] }

function transport (fetch: WebFetch, extra: Partial<RecordTransport> = {}): RecordTransport {
  return { fetch, directFetch: NO_DIRECT, resolveHost: async (host) => DNS[host as keyof typeof DNS] ?? [], direct: false, ...extra }
}

const urlRecord = (url: string, scheme: 'https' | 'http' = 'https'): NameRecord => ({ type: scheme, pointer: { kind: 'url', scheme, url }, provenance: { via: 'fixture' } })
const anchor = (bundleHash: string): NameRecord => ({ type: 'ddoc', pointer: { kind: 'ddoc-root', bundleHash }, provenance: { via: 'fixture' } })

/** The declaration of a site holding `files`, and the root it hashes to. */
async function publish (files: Record<string, string>): Promise<{ declaration: { bundleHash: string, leaves: Record<string, string> }, root: string }> {
  const all = { [MANIFEST_PATH]: '{}', ...files }
  const entries = await Promise.all(Object.entries(all).map(async ([path, text]) => ({ path, byteLength: bytesOf(text).length, leaf: await leafOf(path, bytesOf(text).length, [bytesOf(text)]) })))
  const root = (await bundleTreeFromLeaves(entries)).root
  return { declaration: { bundleHash: root, leaves: Object.fromEntries(entries.map((e) => [e.path, e.leaf])) }, root }
}

const json = (value: unknown): Response => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } })
const withLength = (text: string, headers: Record<string, string> = {}): Response => new Response(text, { headers: { 'content-length': String(bytesOf(text).length), ...headers } })

async function mountChecked (files: Record<string, string>, served: Record<string, Reply> = {}, options: { limits?: RecordSourceLimits } = {}): Promise<{ site: MountedSite, fetch: ReturnType<typeof server>, root: string }> {
  const { declaration, root } = await publish(files)
  const fetch = server({
    [`https://site.example${DDOC_PATH}`]: json(declaration),
    ...Object.fromEntries(Object.entries(files).map(([path, text]) => [`https://site.example${path}`, new Response(text)])),
    // A folder is asked for at its own address.
    ...Object.fromEntries(Object.entries(files).filter(([path]) => path.endsWith('/index.html')).map(([path, text]) => [`https://site.example${path.slice(0, -'index.html'.length)}`, new Response(text)])),
    ...served
  })
  const source = createRecordSource({ row: 'https', transport: transport(fetch), ...options })
  return { site: await source.mount('site.eth', [urlRecord('https://site.example'), anchor(root)]), fetch, root }
}

async function rejection (promise: Promise<unknown>): Promise<ResolutionError> {
  try {
    await promise
  } catch (error) {
    if (error instanceof ResolutionError) return error
    throw error
  }
  throw new Error('did not reject')
}

describe('a record source without a DDOC record', () => {
  const page = '<h1>hello</h1>'
  const world = (): ReturnType<typeof server> => server({
    'https://site.example/': withLength(page, { 'content-type': 'text/html' }),
    'https://site.example/app.js': withLength('1+1', { 'content-type': 'text/javascript' })
  })

  it('supports a url record of its own scheme only', () => {
    const https = createRecordSource({ row: 'https', transport: transport(world()) })
    const http = createRecordSource({ row: 'http', transport: transport(world()) })
    expect(https.id).toBe('https')
    expect(https.supports([urlRecord('https://site.example')])).toBe(true)
    expect(https.supports([urlRecord('http://site.example', 'http')])).toBe(false)
    expect(http.supports([urlRecord('http://site.example', 'http')])).toBe(true)
    expect(https.supports([anchor('sha256:' + 'a'.repeat(64))])).toBe(false)
  })

  it('serves the bytes, names no root, and reports that nothing was checked', async () => {
    const source = createRecordSource({ row: 'https', transport: transport(world()) })
    const record = urlRecord('https://site.example/')
    const site = await source.mount('site.eth', [record])
    expect(site.root).toBeUndefined()
    expect(site.pointers).toEqual([{ step: 'contenthash', name: 'site.eth', pointer: record.pointer, provenance: record.provenance, record: 'https' }])
    const file = await site.open('/app.js')
    expect(file).toMatchObject({ servedPath: '/app.js', size: 3 })
    expect(file.contentType).toBeUndefined()
    expect(await textOf(file)).toBe('1+1')
    expect(site.ddoc()).toEqual({ status: 'unchecked', refusals: [] })
  })

  it('serves a folder path through its index.html', async () => {
    const site = await createRecordSource({ row: 'https', transport: transport(world()) }).mount('site.eth', [urlRecord('https://site.example')])
    const file = await site.open('/')
    expect(file.servedPath).toBe('/index.html')
    expect(await textOf(file)).toBe(page)
  })

  it('still loads a folder when the server redirects its index.html to the folder, which a by-name request cannot follow', async () => {
    const fetch = server({
      'https://site.example/index.html': () => { throw new Error('Redirect was cancelled') },
      'https://site.example/': withLength(page, { 'content-type': 'text/html' })
    })
    const site = await createRecordSource({ row: 'https', transport: transport(fetch) }).mount('site.eth', [urlRecord('https://site.example')])
    expect(await textOf(await site.open('/'))).toBe(page)
    expect(fetch.calls.map((c) => c.url)).toEqual(['https://site.example/'])
  })

  it('serves a site under a path of its server', async () => {
    const fetch = server({ 'https://site.example/me/': withLength(page) })
    const site = await createRecordSource({ row: 'https', transport: transport(fetch) }).mount('site.eth', [urlRecord('https://site.example/me/')])
    expect(await textOf(await site.open('/'))).toBe(page)
    expect(fetch.calls.map((c) => c.url)).toEqual(['https://site.example/me/'])
  })

  it('maps 404 to not-found and 5xx, 403 and a failing connection to unavailable', async () => {
    const fetch = server({
      'https://site.example/gone': new Response('', { status: 410 }),
      'https://site.example/down': new Response('', { status: 503 }),
      'https://site.example/denied': new Response('', { status: 403 }),
      'https://site.example/broken': () => { throw new Error('connect ECONNREFUSED') }
    })
    const site = await createRecordSource({ row: 'https', transport: transport(fetch) }).mount('site.eth', [urlRecord('https://site.example')])
    expect((await rejection(site.open('/nothing'))).failure).toBe('not-found')
    expect((await rejection(site.open('/gone'))).failure).toBe('not-found')
    expect((await rejection(site.open('/down'))).failure).toBe('unavailable')
    expect((await rejection(site.open('/denied'))).failure).toBe('unavailable')
    expect(await rejection(site.open('/broken'))).toMatchObject({ failure: 'unavailable', message: expect.stringContaining('ECONNREFUSED') })
  })

  it('refuses a file over the cap, declared or not', async () => {
    const limits = { maxFileBytes: 10, timeoutMs: 1000, maxRedirects: 5 }
    const fetch = server({
      'https://site.example/declared': withLength('x'.repeat(50)),
      'https://site.example/streamed': new Response('x'.repeat(50))
    })
    const site = await createRecordSource({ row: 'https', transport: transport(fetch), limits }).mount('site.eth', [urlRecord('https://site.example')])
    expect(await rejection(site.open('/declared'))).toMatchObject({ failure: 'unavailable', message: expect.stringContaining('larger than') })
    expect(await rejection(site.open('/streamed'))).toMatchObject({ failure: 'unavailable', message: expect.stringContaining('larger than') })
  })

  it('turns a body that fails while it is read into unavailable, not a raw error', async () => {
    const broken = (): Response => new Response(new ReadableStream<Uint8Array>({ start (controller) { controller.enqueue(bytesOf('par')); controller.error(new Error('connection reset')) } }))
    const fetch = server({ 'https://site.example/broken': broken })
    const site = await createRecordSource({ row: 'https', transport: transport(fetch) }).mount('site.eth', [urlRecord('https://site.example')])
    expect(await rejection(site.open('/broken'))).toMatchObject({ failure: 'unavailable', message: expect.stringContaining('connection reset') })
  })

  it('refuses a body that is not the length it declared', async () => {
    const short = new Response('abc', { headers: { 'content-length': '10' } })
    const fetch = server({ 'https://site.example/short': short })
    const site = await createRecordSource({ row: 'https', transport: transport(fetch) }).mount('site.eth', [urlRecord('https://site.example')])
    const file = await site.open('/short')
    await expect(textOf(file)).rejects.toMatchObject({ failure: 'unavailable' })
  })

  it('lets go of the response of a file opened only for its size and then not read', async () => {
    let cancelled = false
    const held = (): Response => new Response(new ReadableStream<Uint8Array>({ start (controller) { controller.enqueue(bytesOf('abc')) }, cancel () { cancelled = true } }), { headers: { 'content-length': '3' } })
    const site = await createRecordSource({ row: 'https', transport: transport(server({ 'https://site.example/held': held })) }).mount('site.eth', [urlRecord('https://site.example')])
    const file = await site.open('/held')
    expect(file.size).toBe(3)
    expect(cancelled).toBe(false)
    await file.body[Symbol.asyncIterator]().return?.()
    expect(cancelled).toBe(true)
  })

  it('forwards the range it was asked for, and cuts the body itself when the server sends all of it', async () => {
    const fetch = server({
      'https://site.example/ranged': (_url, init) => new Response('2345', { status: 206, headers: { 'content-range': 'bytes 2-5/10', 'content-length': '4', ...(init?.headers as Record<string, string>) } }),
      'https://site.example/whole': withLength('0123456789')
    })
    const site = await createRecordSource({ row: 'https', transport: transport(fetch) }).mount('site.eth', [urlRecord('https://site.example')])
    const ranged = await site.open('/ranged', { start: 2, end: 5 })
    expect(ranged.size).toBe(10)
    expect(await textOf(ranged)).toBe('2345')
    expect((fetch.calls[0]?.init?.headers as Record<string, string>).range).toBe('bytes=2-5')
    const cut = await site.open('/whole', { start: 3, end: 6 })
    expect(cut.size).toBe(10)
    expect(await textOf(cut)).toBe('3456')
  })

  it('refuses a partial answer that is not the range asked for', async () => {
    const fetch = server({ 'https://site.example/odd': new Response('01', { status: 206, headers: { 'content-range': 'bytes 0-1/10' } }) })
    const site = await createRecordSource({ row: 'https', transport: transport(fetch) }).mount('site.eth', [urlRecord('https://site.example')])
    expect((await rejection(site.open('/odd', { start: 2, end: 5 }))).failure).toBe('unavailable')
  })

  it('buffers a compressed answer for its real size instead of trusting content-length', async () => {
    const fetch = server({ 'https://site.example/zipped': new Response('hello world', { headers: { 'content-length': '5', 'content-encoding': 'gzip' } }) })
    const site = await createRecordSource({ row: 'https', transport: transport(fetch) }).mount('site.eth', [urlRecord('https://site.example')])
    const file = await site.open('/zipped')
    expect(file.size).toBe(11)
    expect(await textOf(file)).toBe('hello world')
  })

  it('sets a content type only for a path with no extension, only from the allowed types', async () => {
    const fetch = server({
      'https://site.example/about': withLength('<p>', { 'content-type': 'Text/HTML; charset=UTF-8' }),
      'https://site.example/data': withLength('{}', { 'content-type': 'application/json' }),
      'https://site.example/logo': withLength('<svg/>', { 'content-type': 'image/svg+xml' }),
      'https://site.example/blob': withLength('MZ', { 'content-type': 'application/x-msdownload' }),
      'https://site.example/none': new Response(new Blob(['hi'])),
      'https://site.example/module': withLength('export {}', { 'content-type': 'text/javascript; charset=utf-8' }),
      'https://site.example/page.html': withLength('<p>', { 'content-type': 'application/x-msdownload' })
    })
    const site = await createRecordSource({ row: 'https', transport: transport(fetch) }).mount('site.eth', [urlRecord('https://site.example')])
    expect((await site.open('/about')).contentType).toBe('text/html; charset=utf-8')
    expect((await site.open('/data')).contentType).toBe('application/json')
    expect((await site.open('/logo')).contentType).toBe('image/svg+xml')
    expect((await site.open('/module')).contentType).toBe('text/javascript; charset=utf-8')
    expect((await site.open('/blob')).contentType).toBe('application/octet-stream')
    expect((await site.open('/none')).contentType).toBe('application/octet-stream')
    expect((await site.open('/page.html')).contentType).toBeUndefined()
  })

  it('serves a folder asked for without its slash under the slash form', async () => {
    const fetch = server({
      'https://site.example/docs': new Response(null, { status: 301, headers: { location: '/docs/' } }),
      'https://site.example/docs/': withLength('<p>docs', { 'content-type': 'text/html' })
    })
    const site = await createRecordSource({ row: 'https', transport: transport(fetch) }).mount('site.eth', [urlRecord('https://site.example')])
    const file = await site.open('/docs')
    expect(file.servedPath).toBe('/docs/index.html')
    expect(await textOf(file)).toBe('<p>docs')
  })

  it('follows a redirect within the origin and refuses one to another origin, or past the limit', async () => {
    const fetch = server({
      'https://site.example/old': new Response(null, { status: 301, headers: { location: '/new' } }),
      'https://site.example/new': withLength('moved'),
      'https://site.example/away': new Response(null, { status: 302, headers: { location: 'https://other.example/x' } }),
      'https://site.example/loop': new Response(null, { status: 302, headers: { location: '/loop' } }),
      'https://site.example/lost': new Response(null, { status: 302 })
    })
    const site = await createRecordSource({ row: 'https', transport: transport(fetch) }).mount('site.eth', [urlRecord('https://site.example')])
    expect(await textOf(await site.open('/old'))).toBe('moved')
    expect(await rejection(site.open('/away'))).toMatchObject({ failure: 'unavailable', message: expect.stringContaining('another origin') })
    expect(fetch.calls.some((c) => c.url.startsWith('https://other.example'))).toBe(false)
    expect(await rejection(site.open('/loop'))).toMatchObject({ failure: 'unavailable', message: expect.stringContaining('redirects') })
    expect((await rejection(site.open('/lost'))).failure).toBe('unavailable')
  })

  it('sends no cookie, no credentials and none of a page\'s headers, and follows no redirect on its own', async () => {
    const fetch = world()
    const site = await createRecordSource({ row: 'https', transport: transport(fetch) }).mount('site.eth', [urlRecord('https://site.example')])
    await site.open('/app.js')
    await site.open('/app.js', { start: 0, end: 1 })
    expect(fetch.calls.length).toBeGreaterThan(0)
    for (const { init } of fetch.calls) {
      expect(init).toMatchObject({ method: 'GET', redirect: 'manual', credentials: 'omit' })
      const names = Object.keys((init?.headers ?? {}) as Record<string, string>).map((n) => n.toLowerCase())
      expect(names.filter((n) => ['cookie', 'upgrade', 'origin', 'referer', 'authorization'].includes(n))).toEqual([])
      expect(init?.body).toBeUndefined()
    }
  })

  it('stops a request that outlasts the limit', async () => {
    const fetch: WebFetch = async (_url, init) => await new Promise<Response>((_resolve, reject) => { init?.signal?.addEventListener('abort', () => { reject(init.signal?.reason) }) })
    const limits = { maxFileBytes: 100, timeoutMs: 20, maxRedirects: 5 }
    const source = createRecordSource({ row: 'https', transport: transport(fetch), limits })
    expect(await rejection(source.mount('site.eth', [urlRecord('https://site.example')]).then(async (site) => await site.open('/x')))).toMatchObject({ failure: 'unavailable', message: expect.stringContaining('in time') })
  })

  it('clips a failure reason to what main accepts', async () => {
    const fetch: WebFetch = async () => { throw new Error('x'.repeat(5000)) }
    const site = await createRecordSource({ row: 'https', transport: transport(fetch) }).mount('site.eth', [urlRecord('https://site.example')])
    expect((await rejection(site.open('/x'))).message.length).toBeLessThanOrEqual(MAX_SOURCE_MESSAGE)
  })

  it('refuses a record with a query or a fragment, or one that is not a URL', async () => {
    const source = createRecordSource({ row: 'https', transport: transport(world()) })
    expect((await rejection(source.mount('site.eth', [urlRecord('https://site.example/?a=1')]))).failure).toBe('unsupported')
    expect((await rejection(source.mount('site.eth', [urlRecord('https://site.example/#x')]))).failure).toBe('unsupported')
    expect((await rejection(source.mount('site.eth', [urlRecord('not a url')]))).failure).toBe('unsupported')
    expect((await rejection(source.mount('site.eth', []))).failure).toBe('unsupported')
  })
})

describe('the fence around a record source', () => {
  it('refuses a record naming this computer or a LAN address, before any request', async () => {
    const fetch = server({})
    const https = createRecordSource({ row: 'https', transport: transport(fetch) })
    const http = createRecordSource({ row: 'http', transport: transport(fetch) })
    for (const url of ['https://127.0.0.1/', 'https://localhost/', 'https://192.168.1.2/', 'https://169.254.169.254/', 'https://[::1]/', 'https://site.example:8443/', 'https://lan.example/']) {
      expect((await rejection(https.mount('site.eth', [urlRecord(url)]))).failure).toBe('unavailable')
    }
    for (const url of ['http://127.0.0.1:8080/', 'http://localhost/', 'http://10.0.0.1/', 'http://site.example:8080/']) {
      expect((await rejection(http.mount('site.eth', [urlRecord(url, 'http')]))).failure).toBe('unavailable')
    }
    expect(fetch.calls).toEqual([])
  })

  it('refuses a redirect to this computer without a request to it', async () => {
    const fetch = server({ 'https://site.example/x': new Response(null, { status: 302, headers: { location: 'https://127.0.0.1/secret' } }) })
    const site = await createRecordSource({ row: 'https', transport: transport(fetch) }).mount('site.eth', [urlRecord('https://site.example')])
    await rejection(site.open('/x'))
    expect(fetch.calls).toHaveLength(1)
  })

  it('serves a server on this computer only when told to, on any port', async () => {
    const fetch = server({ 'http://127.0.0.1:8080/': withLength('local') })
    const open = createRecordSource({ row: 'http', transport: transport(fetch), allowLoopback: true })
    const site = await open.mount('site.eth', [urlRecord('http://127.0.0.1:8080/', 'http')])
    expect(await textOf(await site.open('/'))).toBe('local')
    const lan = createRecordSource({ row: 'http', transport: transport(fetch), allowLoopback: true })
    expect((await rejection(lan.mount('site.eth', [urlRecord('http://192.168.1.2:8080/', 'http')]))).failure).toBe('unavailable')
  })

  it('honours the loopback setting only in a build that allows fixtures', () => {
    expect(loopbackAllowed({ recordUrlsOnLoopback: true }, { fixturesAllowed: true })).toBe(true)
    expect(loopbackAllowed({ recordUrlsOnLoopback: true }, { fixturesAllowed: false })).toBe(false)
    expect(loopbackAllowed({}, { fixturesAllowed: true })).toBe(false)
  })

  it('dials both rows at the address it checked when no proxy applies, and by name only while a proxy applies', async () => {
    const dialled: Array<{ url: string, addresses: readonly string[] }> = []
    const directFetch: DirectFetch = async (url, _init, addresses) => { dialled.push({ url, addresses }); return withLength('pinned') }
    for (const row of ['https', 'http'] as const) {
      const direct = createRecordSource({ row, transport: transport(server({}), { directFetch, direct: true }) })
      expect(await textOf(await (await direct.mount('site.eth', [urlRecord(`${row}://site.example`, row)])).open('/x'))).toBe('pinned')
    }
    expect(dialled).toEqual([
      { url: 'https://site.example/x', addresses: ['93.184.216.34'] },
      { url: 'http://site.example/x', addresses: ['93.184.216.34'] }
    ])
    const named = server({ 'http://site.example/x': withLength('named') })
    const proxied = createRecordSource({ row: 'http', transport: transport(named, { directFetch: NO_DIRECT, direct: false }) })
    expect(await textOf(await (await proxied.mount('site.eth', [urlRecord('http://site.example', 'http')])).open('/x'))).toBe('named')
  })
})

describe('a record source with a DDOC record', () => {
  const files = { '/index.html': '<h1>ok</h1>', '/app.js': 'run()', '/docs/index.html': '<p>docs', '/about': '<p>about', '/LICENSE': 'MIT' }

  it('checks every file against its leaf and reports DDOC met', async () => {
    const { site, root } = await mountChecked(files)
    expect(site.root).toEqual({ kind: 'ddoc', bundleHash: root })
    const file = await site.open('/app.js')
    expect(file).toMatchObject({ servedPath: '/app.js', size: 5 })
    expect(await textOf(file)).toBe('run()')
    expect(site.ddoc()).toEqual({ status: 'met', refusals: [] })
  })

  it('serves a folder through its index, with or without the slash form', async () => {
    const { site, fetch } = await mountChecked(files)
    expect((await site.open('/')).servedPath).toBe('/index.html')
    expect((await site.open('/docs/')).servedPath).toBe('/docs/index.html')
    const bare = await site.open('/docs')
    expect(bare.servedPath).toBe('/docs/index.html')
    expect(await textOf(bare)).toBe('<p>docs')
    // The folder is asked for once: its bare and its slash form are one file, and the last file checked is kept for the next open of it.
    expect(fetch.calls.map((c) => c.url).filter((u) => !u.endsWith(DDOC_PATH))).toEqual(['https://site.example/', 'https://site.example/docs/'])
  })

  it('still loads a folder when the server redirects its index.html to the folder, which a by-name request cannot follow', async () => {
    const { site } = await mountChecked(files, { 'https://site.example/index.html': () => { throw new Error('Redirect was cancelled') } })
    expect(await textOf(await site.open('/'))).toBe('<h1>ok</h1>')
  })

  it('serves an extensionless leaf with the server\'s type when it is an allowed one, and as a download otherwise', async () => {
    const { site } = await mountChecked(files, { 'https://site.example/about': new Response('<p>about', { headers: { 'content-type': 'text/html; charset=UTF-8' } }), 'https://site.example/LICENSE': new Response('MIT', { headers: { 'content-type': 'application/x-msdownload' } }) })
    expect((await site.open('/about')).contentType).toBe('text/html; charset=utf-8')
    expect((await site.open('/LICENSE')).contentType).toBe('application/octet-stream')
    expect((await site.open('/app.js')).contentType).toBeUndefined()
    expect((await site.open('/')).contentType).toBeUndefined()
  })

  it('turns a body that fails while it is read into unavailable, and fails nothing of DDOC', async () => {
    const broken = (): Response => new Response(new ReadableStream<Uint8Array>({ start (controller) { controller.enqueue(bytesOf('ru')); controller.error(new Error('connection reset')) } }))
    const { site } = await mountChecked(files, { 'https://site.example/app.js': broken })
    expect(await rejection(site.open('/app.js'))).toMatchObject({ failure: 'unavailable', message: expect.stringContaining('connection reset') })
    expect(site.ddoc().status).toBe('met')
  })

  it('fetches the whole file and slices it, never forwarding a range', async () => {
    const { site, fetch } = await mountChecked(files)
    const part = await site.open('/app.js', { start: 1, end: 2 })
    expect(part.size).toBe(5)
    expect(await textOf(part)).toBe('un')
    const calls = fetch.calls.filter((c) => c.url.endsWith('/app.js'))
    expect(calls).toHaveLength(1)
    expect(Object.keys((calls[0]?.init?.headers ?? {}) as Record<string, string>)).toEqual([])
  })

  it('reads a file once for a request that opens it for its size and again for a range, and again for the next range of it', async () => {
    const { site, fetch } = await mountChecked(files)
    expect((await site.open('/app.js')).size).toBe(5)
    expect(await textOf(await site.open('/app.js', { start: 1, end: 2 }))).toBe('un')
    expect(await textOf(await site.open('/app.js', { start: 3, end: 4 }))).toBe('()')
    expect(fetch.calls.filter((c) => c.url.endsWith('/app.js'))).toHaveLength(1)
    await site.open('/index.html')
    await site.open('/app.js')
    expect(fetch.calls.filter((c) => c.url.endsWith('/app.js')), 'another file displaces it').toHaveLength(2)
  })

  it('never keeps a file that failed its check, nor one too large to hold for the next open', async () => {
    const { site, fetch } = await mountChecked(files, { 'https://site.example/app.js': new Response('steal()') })
    for (let tries = 0; tries < 2; tries++) await rejection(site.open('/app.js'))
    expect(fetch.calls.filter((c) => c.url.endsWith('/app.js'))).toHaveLength(2)
    const large = await mountChecked({ '/big.bin': 'x'.repeat(9 * 1024 * 1024) })
    await large.site.open('/big.bin')
    await large.site.open('/big.bin', { start: 0, end: 9 })
    expect(large.fetch.calls.filter((c) => c.url.endsWith('/big.bin')), 'the hand-off serves the open that follows').toHaveLength(1)
    await large.site.open('/big.bin', { start: 10, end: 19 })
    expect(large.fetch.calls.filter((c) => c.url.endsWith('/big.bin')), 'the hand-off is used up and the file is too large to retain').toHaveLength(2)
  })

  it('answers the declaration of an anchored mount from the bytes it checked', async () => {
    const { site, root } = await mountChecked(files)
    const opened = await site.open(DDOC_PATH)
    expect(opened.contentType).toBe('application/json')
    expect(JSON.parse(await textOf(opened)).bundleHash).toBe(root)
  })

  it('refuses a file that is not its leaf, serves none of it, and reports DDOC failed', async () => {
    const { site } = await mountChecked(files, { 'https://site.example/app.js': new Response('steal()') })
    const failure = await rejection(site.open('/app.js'))
    expect(failure).toMatchObject({ failure: 'unverifiable', sourceFault: true })
    expect(site.ddoc()).toEqual({ status: 'failed', resource: '/app.js', refusals: [{ source: 'https', resource: '/app.js' }] })
    expect(await textOf(await site.open('/index.html'))).toBe('<h1>ok</h1>')
  })

  it('refuses a file of another length with the right prefix', async () => {
    const { site } = await mountChecked(files, { 'https://site.example/app.js': new Response('run()extra') })
    expect((await rejection(site.open('/app.js'))).failure).toBe('unverifiable')
  })

  it('answers not-found for a path the tree does not hold, without asking the server', async () => {
    const { site, fetch } = await mountChecked(files, { 'https://site.example/extra.js': new Response('x') })
    expect(await rejection(site.open('/extra.js'))).toMatchObject({ failure: 'not-found', message: expect.stringContaining('hash tree') })
    expect(fetch.calls.some((c) => c.url.endsWith('/extra.js'))).toBe(false)
    expect(site.ddoc().status).toBe('met')
  })

  it('maps a missing or failing file to not-found or unavailable, which do not fail DDOC', async () => {
    const { site } = await mountChecked(files, { 'https://site.example/app.js': new Response('', { status: 503 }), 'https://site.example/index.html': new Response('', { status: 404 }) })
    expect((await rejection(site.open('/app.js'))).failure).toBe('unavailable')
    expect((await rejection(site.open('/index.html'))).failure).toBe('not-found')
    expect(site.ddoc().status).toBe('met')
  })

  it('refuses a file over the cap', async () => {
    const limits = { maxFileBytes: 4, timeoutMs: 1000, maxRedirects: 5 }
    const { site } = await mountChecked(files, {}, { limits })
    expect((await rejection(site.open('/app.js'))).failure).toBe('unavailable')
  })

  it('refuses a declaration that is not the tree the record names', async () => {
    const { declaration } = await publish(files)
    const other = await publish({ ...files, '/extra.js': 'x' })
    const lying = { ...declaration, leaves: other.declaration.leaves }
    const fetch = server({ [`https://site.example${DDOC_PATH}`]: json(lying) })
    const source = createRecordSource({ row: 'https', transport: transport(fetch) })
    expect(await rejection(source.mount('site.eth', [urlRecord('https://site.example'), anchor(declaration.bundleHash)]))).toMatchObject({ failure: 'unverifiable', sourceFault: true })
    const renamed = server({ [`https://site.example${DDOC_PATH}`]: json(other.declaration) })
    expect(await rejection(createRecordSource({ row: 'https', transport: transport(renamed) }).mount('site.eth', [urlRecord('https://site.example'), anchor(declaration.bundleHash)]))).toMatchObject({ failure: 'unverifiable', sourceFault: true })
  })

  it('refuses a missing or unreadable declaration as unverifiable, and an unreachable one as unavailable', async () => {
    const { root } = await publish(files)
    const record = [urlRecord('https://site.example'), anchor(root)]
    const missing = createRecordSource({ row: 'https', transport: transport(server({})) })
    expect(await rejection(missing.mount('site.eth', record))).toMatchObject({ failure: 'unverifiable', sourceFault: true })
    const html = createRecordSource({ row: 'https', transport: transport(server({ [`https://site.example${DDOC_PATH}`]: new Response('<html>') })) })
    expect((await rejection(html.mount('site.eth', record))).failure).toBe('unverifiable')
    const down = createRecordSource({ row: 'https', transport: transport(server({ [`https://site.example${DDOC_PATH}`]: new Response('', { status: 503 }) })) })
    expect((await rejection(down.mount('site.eth', record))).failure).toBe('unavailable')
  })

  it('checks the http row the same way', async () => {
    const { declaration, root } = await publish(files)
    const fetch = server({ [`http://site.example${DDOC_PATH}`]: json(declaration), 'http://site.example/app.js': new Response('run()') })
    const site = await createRecordSource({ row: 'http', transport: transport(fetch) }).mount('site.eth', [urlRecord('http://site.example', 'http'), anchor(root)])
    expect(site.root).toEqual({ kind: 'ddoc', bundleHash: root })
    expect(await textOf(await site.open('/app.js'))).toBe('run()')
  })
})
