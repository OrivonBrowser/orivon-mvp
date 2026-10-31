import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { hasJspi, jspiWebAssembly } from '../../wasi/tests/support/jspi.js'
import { instantiateFrom } from '../../wasi-p2/tests/support/component-fixture.js'
import { createOpfsFs } from '../integration-opfs.js'
import { runIntegrationComponent } from '../integration-component.js'
import type { IntegrationComponentDeps, IntegrationParent } from '../integration-component.js'
import type { ComponentOutcome, ComponentStart, FromComponent, ToComponent } from '../integration-component-protocol.js'
import type { WitValue } from '../integration-value.js'
import { FakeDirectory } from './support/fake-opfs.js'

// The committed library (`lib-hash`, a SHA-256 component that imports nothing) and the component that links it, as the Worker's
// dependencies read them: the files of their site by address, and jco's glue evaluated against the JSPI namespace.
const FILES = join(import.meta.dirname, '..', '..', '..', '..', 'test', 'apps', 'integrations', 'libraries', 'files', 'component')
const ORIGIN = 'https://library-component.eth'
const CODE = 'LIBHASH_0_1@library-component.eth'
const START: ComponentStart = {
  type: 'integration-component',
  role: 'provider',
  glue: `${ORIGIN}/logic/consumer.p2/consumer.js`,
  base: `${ORIGIN}/logic/consumer.p2/`,
  egress: false,
  libraries: { 'lib.hash@0.1.0': { glue: `${ORIGIN}/libs/lib-hash.p2/lib-hash.js`, base: `${ORIGIN}/libs/lib-hash.p2/` } }
}

const fileAt = (url: string): Buffer => readFileSync(join(FILES, new URL(url).pathname))

function deps (edit?: (url: string, text: string) => string): IntegrationComponentDeps {
  return {
    wasm: jspiWebAssembly,
    fs: createOpfsFs(new FakeDirectory()),
    fetchText: async (url) => edit === undefined ? fileAt(url).toString('utf8') : edit(url, fileAt(url).toString('utf8')),
    fetchBytes: async (url) => {
      const bytes = fileAt(url)
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
    },
    loadGlue: async (_url, text) => instantiateFrom(text, jspiWebAssembly)
  }
}

function rig (): { parent: IntegrationParent, posted: FromComponent[], send: (message: ToComponent) => void, next: (type: FromComponent['type']) => Promise<FromComponent> } {
  const posted: FromComponent[] = []
  const handlers: Array<(message: ToComponent) => void> = []
  const waiting: Array<{ type: string, resolve: (message: FromComponent) => void }> = []
  return {
    posted,
    parent: {
      post: (message) => {
        posted.push(message)
        const index = waiting.findIndex((candidate) => candidate.type === message.type)
        if (index >= 0) waiting.splice(index, 1)[0]!.resolve(message)
      },
      onMessage: (handler) => { handlers.push(handler) }
    },
    send: (message) => { handlers.forEach((handler) => { handler(message) }) },
    next: async (type) => posted.find((message) => message.type === type) ?? await new Promise((resolve) => { waiting.push({ type, resolve }) })
  }
}

let nextId = 0
async function call (far: ReturnType<typeof rig>, fn: string, data: Uint8Array): Promise<ComponentOutcome> {
  nextId += 1
  const id = nextId
  const args: WitValue[] = [{ nodes: [{ tag: 'bytes', val: data }], root: 0 }]
  far.send({ type: 'component-call', id, code: CODE, function: fn, args, context: { id: 100 + id, depth: 0, remainingMs: 5000 } })
  for (;;) {
    const found = far.posted.find((message) => message.type === 'component-result' && message.id === id)
    if (found?.type === 'component-result') return found.outcome
    await new Promise<void>((resolve) => { setTimeout(resolve, 5) })
  }
}

const sha256 = (data: Uint8Array): Buffer => createHash('sha256').update(data).digest()
const textOf = (outcome: ComponentOutcome): unknown => outcome.ok ? (outcome.value.nodes[outcome.value.root] as { val?: unknown }).val : outcome
const abc = new TextEncoder().encode('abc')

describe.skipIf(!hasJspi)('the committed component that links the committed library, in the Worker', () => {
  it('instantiates against the library\'s exports as its import and answers calls that cross into it', async () => {
    const far = rig()
    void runIntegrationComponent(START, far.parent, deps())
    expect(await far.next('component-ready')).toEqual({ type: 'component-ready', background: false })
    const digest = await call(far, 'digest', abc)
    expect(digest.ok && Buffer.from((digest.value.nodes[digest.value.root] as { val: Uint8Array }).val).equals(sha256(abc))).toBe(true)
    expect(textOf(await call(far, 'hex', abc))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(textOf(await call(far, 'twice', abc))).toBe(sha256(sha256(abc)).toString('hex'))
  })

  it('answers a large input and many calls in a row as the platform does', async () => {
    const far = rig()
    void runIntegrationComponent(START, far.parent, deps())
    await far.next('component-ready')
    const large = new Uint8Array(512 * 1024).map((_value, index) => (index * 31 + 7) & 0xff)
    expect(textOf(await call(far, 'hex', large))).toBe(sha256(large).toString('hex'))
    for (let round = 0; round < 50; round += 1) {
      const data = new Uint8Array([round, 255 - round])
      expect(textOf(await call(far, 'hex', data))).toBe(sha256(data).toString('hex'))
    }
  })

  it('does not start when the site declares no library for the import, naming it', async () => {
    const far = rig()
    void runIntegrationComponent({ ...START, libraries: {} }, far.parent, deps())
    expect(await far.next('component-failed')).toMatchObject({ reason: expect.stringMatching(/lib\.hash@0\.1\.0.*declares no library/) })
  })

  it('does not start when the glue of the library was edited to ask for a socket', async () => {
    const far = rig()
    void runIntegrationComponent(START, far.parent, deps((url, text) => url.endsWith('lib-hash.js') ? `${text}\nconst reach = imports['wasi:sockets/tcp']` : text))
    expect(await far.next('component-failed')).toMatchObject({ reason: expect.stringMatching(/lib\.hash@0\.1\.0.*wasi:sockets\/tcp/) })
  })
})
