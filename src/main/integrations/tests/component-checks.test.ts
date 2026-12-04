import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import type { BundleFiles } from '../conformance-at-install.js'
import { checkComponent, runsAsComponent } from '../component-checks.js'
import { declaresSocketKind } from '../declared-sockets.js'

const FILES = join(import.meta.dirname, '..', '..', '..', '..', 'test', 'apps', 'integrations', 'component-logic', 'files')

const MODULE = 'logic/component-logic.wasm'
const GLUE = 'logic/component-logic.p2/component-logic.js'
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
const committed = (path: string): Buffer => readFileSync(join(FILES, path))
const declaration = (extra: Partial<Integration> = {}): Integration =>
  ({ type: 'crypto', id: 'calc', name: 'Calc', codes: ['CALC_0_1@component-logic.eth'], hosting: 'component', module: MODULE, hash: sha256(committed(MODULE)), ...extra }) as Integration

/** A bundle of the committed files, with `changed` replacing some of them. */
function bundle (changed: Record<string, string | Uint8Array | null> = {}): BundleFiles {
  return {
    origin: 'https://component-logic.eth',
    read: async (path) => {
      const replaced = changed[path.replace(/^\//, '')]
      if (replaced === null) return undefined
      if (replaced !== undefined) return typeof replaced === 'string' ? new TextEncoder().encode(replaced) : replaced
      try { return committed(path.replace(/^\//, '')) } catch { return undefined }
    }
  }
}

const glueWith = (edit: (glue: string) => string): string => edit(committed(GLUE).toString('utf8'))

describe('what an install proves of a component', () => {
  it('accepts the committed logic component', async () => {
    expect(await checkComponent(declaration(), bundle())).toBeUndefined()
  })

  it('asks nothing of a declaration that does not run as a component, a library included', async () => {
    expect(runsAsComponent(declaration())).toBe(true)
    expect(runsAsComponent({ type: 'library', id: 'lib', name: 'Lib', library: 'lib', module: MODULE, hash: 'a'.repeat(64) } as unknown as Integration)).toBe(false)
    expect(await checkComponent({ type: 'tunnel', id: 'tunnel', name: 'Tunnel', kinds: ['tcp'], entry: 'index.html' } as Integration, bundle())).toBeUndefined()
    expect(await checkComponent({ type: 'library', id: 'lib', name: 'Lib', library: 'lib', module: MODULE, hash: 'a'.repeat(64) } as unknown as Integration, bundle({ [MODULE]: null }))).toBeUndefined()
  })

  it('refuses a module that is not the file its declaration names', async () => {
    const refusal = await checkComponent(declaration({ hash: 'f'.repeat(64) }), bundle())
    expect(refusal).toMatchObject({ code: 'module-hash' })
    const swapped = await checkComponent(declaration(), bundle({ [MODULE]: new Uint8Array([0, 97, 115, 109]) }))
    expect(swapped).toMatchObject({ code: 'module-hash' })
  })

  it('refuses a module or glue the site does not publish', async () => {
    expect(await checkComponent(declaration(), bundle({ [MODULE]: null }))).toMatchObject({ code: 'file-missing' })
    expect(await checkComponent(declaration(), bundle({ [GLUE]: null }))).toMatchObject({ code: 'file-missing' })
  })

  it('refuses glue whose core modules the site does not publish, so an install that could not run is not added', async () => {
    expect(await checkComponent(declaration(), bundle({ 'logic/component-logic.p2/component-logic.core.wasm': null }))).toMatchObject({ code: 'file-missing' })
    expect(await checkComponent(declaration(), bundle({ 'logic/component-logic.p2/component-logic.core3.wasm': null }))).toMatchObject({ code: 'file-missing' })
  })

  it('refuses a module that is not a .wasm file', async () => {
    expect(await checkComponent(declaration({ module: 'logic/component-logic.js' } as Partial<Integration>), bundle())).toMatchObject({ code: 'glue-refused' })
  })

  it('refuses a glue that is not the output of jco', async () => {
    expect(await checkComponent(declaration(), bundle({ [GLUE]: 'export const instantiate = 1' }))).toMatchObject({ code: 'glue-refused' })
  })

  it.each([
    ['names the sockets an import at a time', "\nconst socket = imports['wasi:sockets/tcp']"],
    ['hands a fetch of its own to http', "\nconst http = imports['wasi:http/outgoing-handler']"],
    ['names a socket function without its version', "\nx.fnName = 'wasi:sockets/tcp#connect'"],
    ['names a socket function the way jco writes it', "\nx.fnName = 'wasi:sockets/tcp-create-socket@0.2.3#create-tcp-socket'"]
  ])('refuses a hand-edited glue that %s, though the module still matches its hash', async (_name, addition) => {
    const refusal = await checkComponent(declaration(), bundle({ [GLUE]: glueWith((glue) => glue + addition) }))
    expect(refusal).toMatchObject({ code: 'glue-refused' })
    expect(refusal?.words).toMatch(/wasi:(sockets|http)/)
  })

  it('lets a component of an egress type name sockets, and still refuses http', async () => {
    const sockets = bundle({ [GLUE]: glueWith((glue) => `${glue}\nconst socket = imports['wasi:sockets/tcp']`) })
    expect(await checkComponent(declaration(), sockets, true)).toBeUndefined()
    const http = bundle({ [GLUE]: glueWith((glue) => `${glue}\nconst http = imports['wasi:http/outgoing-handler']`) })
    expect(await checkComponent(declaration(), http, true)).toMatchObject({ code: 'glue-refused' })
  })

  it.each([
    ['a tcp connect', { net: { tcp: { connect: ['127.0.0.1:11434'] } } }],
    ['a tcp listen at either scope', { net: { tcp: { listen: { local: ['8333'] } } } }],
    ['a datagram bind', { net: { udp: { bind: { network: ['6881'] } } } }],
    ['a datagram send', { net: { udp: { send: ['*:*'] } } }],
    ['an https connect', { net: { https: { connect: ['rpc.example:443'] } } }]
  ])('lets a component of a type with no network name sockets when its declaration asks for %s, and still refuses http', async (_name, capabilities) => {
    const asking = declaration({ capabilities } as Partial<Integration>)
    expect(declaresSocketKind(asking)).toBe(true)
    expect(await checkComponent(asking, bundle({ [GLUE]: glueWith((glue) => `${glue}\nconst socket = imports['wasi:sockets/udp']`) }))).toBeUndefined()
    expect(await checkComponent(asking, bundle({ [GLUE]: glueWith((glue) => `${glue}\nconst http = imports['wasi:http/outgoing-handler']`) }))).toMatchObject({ code: 'glue-refused' })
  })

  it('refuses sockets to a declaration that asks for nothing a socket serves, whatever else it declares', async () => {
    for (const capabilities of [undefined, {}, { net: {} }, { net: { tcp: {} } }, { net: { udp: { bind: {} } } }, { secrets: {}, fetch: {} }]) {
      const quiet = declaration(capabilities === undefined ? {} : { capabilities } as Partial<Integration>)
      expect(declaresSocketKind(quiet)).toBe(false)
      expect(await checkComponent(quiet, bundle({ [GLUE]: glueWith((glue) => `${glue}\nconst socket = imports['wasi:sockets/tcp']`) }))).toMatchObject({ code: 'glue-refused' })
    }
  })

  it('refuses glue transpiled without the host\'s list of imports to suspend, naming the command to use', async () => {
    const lowered = glueWith((glue) => glue.replace(/([\w$]+)\.manuallyAsync\s*=\s*!0/g, 'void 0'))
    const refusal = await checkComponent(declaration(), bundle({ [GLUE]: lowered }))
    expect(refusal).toMatchObject({ code: 'glue-refused' })
    expect(refusal?.words).toMatch(/jco transpile/)
  })
})
