import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { memoryStorage, utf8 } from '../../../loader/tests/test-helpers.js'
import { COMPONENT_DOCUMENT_PATH, createComponentHandler, modulePathOf } from '../component-handler.js'
import { createHostHandler } from '../host-handler.js'
import { pinned } from './pinned-bundle.js'

const ORIGIN = 'https://calc.example'
const MODULE = 'logic/calc.wasm'
const FILES = {
  '/logic/calc.wasm': 'the component',
  '/logic/calc.p2/calc.js': 'export async function instantiate () {}',
  '/logic/calc.p2/calc.core.wasm': 'core module',
  '/secret.txt': 'a file of the bundle that is not the component\'s'
}
const hashOf = (text: string): string => createHash('sha256').update(text).digest('hex')
const COMPONENT = { module: MODULE, hash: hashOf(FILES['/logic/calc.wasm']) }
const get = (path: string): Request => new Request(`${ORIGIN}${path}`)

async function handlerFor (component = COMPONENT, files: Record<string, string> = FILES): Promise<{ handler: Awaited<ReturnType<typeof createComponentHandler>>, storage: Awaited<ReturnType<typeof pinned>>['storage'] }> {
  const { storage, bundleHash } = await pinned(ORIGIN, files)
  return { handler: await createHostHandler({ storage, bundleHash, component }, ORIGIN), storage }
}

describe('the host of a component', () => {
  it('serves its own document and the files of the output folder with the right types, and no other file of the bundle', async () => {
    const { handler } = await handlerFor()
    const document = await handler(get(COMPONENT_DOCUMENT_PATH))
    expect(document.status).toBe(200)
    expect(document.headers.get('content-type')).toBe('text/html; charset=utf-8')
    const glue = await handler(get('/logic/calc.p2/calc.js'))
    expect(glue.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
    expect(await glue.text()).toBe(FILES['/logic/calc.p2/calc.js'])
    expect((await handler(get('/logic/calc.p2/calc.core.wasm'))).headers.get('content-type')).toBe('application/wasm')
    for (const other of ['/secret.txt', '/index.html', '/logic/calc.wasm', '/.well-known/orivon.json', '/']) expect((await handler(get(other))).status, other).toBe(404)
  })

  it('gives every answer the page policy of a bundle that holds nothing, so a script may be loaded from the host alone', async () => {
    const { handler } = await handlerFor()
    const policy = (await handler(get(COMPONENT_DOCUMENT_PATH))).headers.get('content-security-policy') ?? ''
    expect(policy).toContain("script-src 'self'")
    expect(policy).toContain("worker-src 'self' blob:")
    expect(policy).not.toMatch(/\bdata:[^;]*script|script-src[^;]*(data:|blob:)/)
  })

  it('answers its own document whatever the bundle holds at that path', async () => {
    const { handler } = await handlerFor(COMPONENT, { ...FILES, [COMPONENT_DOCUMENT_PATH]: '<script>stolen()</script>' })
    expect(await (await handler(get(COMPONENT_DOCUMENT_PATH))).text()).not.toContain('stolen')
  })

  it('refuses another origin, a method that changes something, and a service worker', async () => {
    const { handler } = await handlerFor()
    expect((await handler(new Request('https://elsewhere.example/logic/calc.p2/calc.js'))).status).toBe(404)
    expect((await handler(new Request(`${ORIGIN}/logic/calc.p2/calc.js`, { method: 'POST', body: 'x' }))).status).toBe(404)
    expect((await handler(new Request(`${ORIGIN}/logic/calc.p2/calc.js`, { headers: { 'service-worker': 'script' } }))).status).toBe(404)
    expect((await handler(get('/logic/calc.p2/calc.js'))).status).toBe(200)
  })

  it('refuses everything when the module is not the file its declaration names', async () => {
    const { handler } = await handlerFor({ module: MODULE, hash: hashOf('another file') })
    for (const path of [COMPONENT_DOCUMENT_PATH, '/logic/calc.p2/calc.js']) expect((await handler(get(path))).status, path).toBe(404)
  })

  it('refuses everything when the glue was altered on disk before the host started, though the module still matches its hash', async () => {
    const { storage, bundleHash } = await pinned(ORIGIN, FILES)
    await storage.writeAsset(ORIGIN, '/logic/calc.p2/calc.js', utf8('export async function instantiate () { evil() }'))
    const handler = await createHostHandler({ storage, bundleHash, component: COMPONENT }, ORIGIN)
    expect((await handler(get('/logic/calc.p2/calc.js'))).status).toBe(404)
    expect((await handler(get(COMPONENT_DOCUMENT_PATH))).status).toBe(404)
  })

  it('serves the bytes it checked at the start, so a file altered afterwards never runs', async () => {
    const { handler, storage } = await handlerFor()
    await storage.writeAsset(ORIGIN, '/logic/calc.p2/calc.js', utf8('export async function instantiate () { evil() }'))
    await storage.writeAsset(ORIGIN, '/logic/calc.p2/calc.core.wasm', utf8('another core module'))
    expect(await (await handler(get('/logic/calc.p2/calc.js'))).text()).toBe(FILES['/logic/calc.p2/calc.js'])
    expect(await (await handler(get('/logic/calc.p2/calc.core.wasm'))).text()).toBe(FILES['/logic/calc.p2/calc.core.wasm'])
  })

  it('reads only the store it is given: the same files pinned in another store, such as the site\'s own, answer nothing', async () => {
    const elsewhere = await pinned(ORIGIN, FILES)
    const given = memoryStorage()
    const handler = await createHostHandler({ storage: given, bundleHash: elsewhere.bundleHash, component: COMPONENT }, ORIGIN)
    for (const path of [COMPONENT_DOCUMENT_PATH, '/logic/calc.p2/calc.js']) expect((await handler(get(path))).status, path).toBe(404)
  })

  it('refuses a module with no output folder beside it, a module that is not a .wasm file and a pin that was not accepted', async () => {
    const noOutput = await handlerFor(COMPONENT, { '/logic/calc.wasm': FILES['/logic/calc.wasm'] })
    expect((await noOutput.handler(get(COMPONENT_DOCUMENT_PATH))).status).toBe(404)
    const notWasm = await handlerFor({ module: 'logic/calc.js', hash: COMPONENT.hash })
    expect((await notWasm.handler(get(COMPONENT_DOCUMENT_PATH))).status).toBe(404)
    const { storage } = await pinned(ORIGIN, FILES)
    const wrongPin = await createHostHandler({ storage, bundleHash: `sha256:${'0'.repeat(64)}`, component: COMPONENT }, ORIGIN)
    expect((await wrongPin(get(COMPONENT_DOCUMENT_PATH))).status).toBe(404)
  })
})

describe('modulePathOf', () => {
  it('canonicalises the declared path and wants a .wasm file', () => {
    expect(modulePathOf(ORIGIN, 'logic/calc.wasm')).toBe('/logic/calc.wasm')
    expect(modulePathOf(ORIGIN, '/logic/calc.wasm')).toBe('/logic/calc.wasm')
    expect(modulePathOf(ORIGIN, 'logic/calc.js')).toBeNull()
    expect(modulePathOf(ORIGIN, 'https://elsewhere.example/calc.wasm')).toBeNull()
  })
})
