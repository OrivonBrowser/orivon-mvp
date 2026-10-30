// The committed library and the component that links it (test/apps/integrations/libraries/, component-site.mjs) against the checks an
// install makes of them, and against the hashes their BUILD.md and SHA256SUMS list.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LIBRARY_COMPONENT_LIBRARY, LIBRARY_GLUE_PATH, CONSUMER_GLUE_PATH, libraryComponentFiles, libraryComponentIntegrations, libraryComponentSiteFiles } from '../../../../test/apps/integrations/libraries/component-site.mjs'
import type { Integration } from '../../../contracts/index.js'
import { readIntegrations } from '../../../loader/manifest/integrations.js'
import { libraryGlueRefusal } from '../../../shim/wasi-p2/glue-check.js'
import { libraryImportsOf } from '../../../shim/wasi-p2/jco-output.js'
import { validateModule } from '../../../standards/validate-module.js'
import { checkComponent } from '../component-checks.js'
import type { BundleFiles } from '../conformance-at-install.js'
import { checkLibrary } from '../library-items.js'

const FOLDER = join(import.meta.dirname, '..', '..', '..', '..', 'test', 'apps', 'integrations', 'libraries')
const ORIGIN = 'https://library-component.eth'
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
const site = libraryComponentSiteFiles()
const declarations = libraryComponentIntegrations() as unknown as Integration[]
const [standard, library, consumer] = declarations as [Integration, Integration, Integration]
const bundle = (files: Record<string, Uint8Array> = libraryComponentFiles()): BundleFiles => ({ origin: ORIGIN, read: async (path) => files[path.replace(/^\//, '')] })
const edited = (path: string, add: string): Record<string, Uint8Array> => ({ ...libraryComponentFiles(), [path]: new TextEncoder().encode(`${new TextDecoder().decode(libraryComponentFiles()[path])}\n${add}`) })

describe('the site of the component that links a library', () => {
  it('is a manifest this build reads, with a standard, a library and a component', () => {
    const manifest = JSON.parse(site['.well-known/orivon.json'] as string) as { integrations: unknown[] }
    expect(readIntegrations(manifest as unknown as Record<string, unknown>).ignored).toEqual([])
    expect(declarations.map((declaration) => declaration.type)).toEqual(['standard', 'library', 'crypto'])
    expect(library).toMatchObject({ library: LIBRARY_COMPONENT_LIBRARY, module: 'libs/lib-hash.wasm' })
    expect(consumer).toMatchObject({ hosting: 'component', codes: ['LIBHASH_0_1@library-component.eth'], module: 'logic/consumer.wasm' })
    expect(libraryComponentIntegrations({ library: false }).map((declaration) => (declaration as { type: string }).type)).toEqual(['standard', 'crypto'])
  })

  it('lists every file it ships as an asset', () => {
    const manifest = JSON.parse(site['.well-known/orivon.json'] as string) as { assets: string[] }
    expect(manifest.assets.sort()).toEqual(Object.keys(libraryComponentFiles()).sort())
  })

  it('states the hashes of the bytes it ships', () => {
    const files = libraryComponentFiles()
    expect((library as { hash: string }).hash).toBe(sha256(files['libs/lib-hash.wasm'] as Uint8Array))
    expect((consumer as { hash: string }).hash).toBe(sha256(files['logic/consumer.wasm'] as Uint8Array))
    expect((standard as { hash: string }).hash).toBe(sha256(files['standards/libhash-0-1.json'] as Uint8Array))
  })

  it('lists in BUILD.md and in SHA256SUMS the SHA-256 of every file it ships', () => {
    const shipped = Object.fromEntries(Object.entries(libraryComponentFiles()).map(([path, bytes]) => [path, sha256(bytes)]))
    const build = readFileSync(join(FOLDER, 'BUILD.md'), 'utf8')
    const listed = Object.fromEntries([...build.matchAll(/^\| `([^`]+)`[^|]*\| `([0-9a-f]{64})` \|$/gm)].filter((row) => (row[1] as string) in shipped).map((row) => [row[1], row[2]]))
    expect(listed).toEqual(shipped)
    const sums = Object.fromEntries(readFileSync(join(FOLDER, 'SHA256SUMS'), 'utf8').split('\n').filter((line) => line.includes('files/component/')).map((line) => {
      const [hash, path] = line.split(/\s+/) as [string, string]
      return [path.replace('files/component/', ''), hash]
    }))
    expect(sums).toEqual(shipped)
  })

  it('defines a crypto standard whose every function has no effect, and names the functions the component implements', () => {
    const result = validateModule(JSON.parse(readFileSync(join(FOLDER, 'files', 'component', 'standards', 'libhash-0-1.json'), 'utf8')))
    if (!result.ok) throw new Error(result.errors.join('; '))
    expect(result.module).toMatchObject({ code: 'LIBHASH_0_1@library-component.eth', kind: 'crypto' })
    expect(Object.keys(result.module.functions).sort()).toEqual(['digest', 'hex', 'twice'])
    expect(Object.values(result.module.functions).map((fn) => fn.effect)).toEqual(Array(3).fill('none'))
  })
})

describe('the glue of the committed pair', () => {
  const glue = (path: string): string => new TextDecoder().decode(libraryComponentFiles()[path])

  it('has a component that links exactly the library the site declares, under the id it declares', () => {
    expect(libraryImportsOf(glue(CONSUMER_GLUE_PATH))).toEqual([{ interface: 'orivon:lib/hash', declared: LIBRARY_COMPONENT_LIBRARY }])
  })

  it('has a library whose glue names no interface of the host at all', () => {
    expect(libraryGlueRefusal(glue(LIBRARY_GLUE_PATH))).toBeNull()
    expect(glue(LIBRARY_GLUE_PATH)).not.toMatch(/wasi:/)
  })
})

describe('what an install makes of the pair', () => {
  it('accepts the component and the library', async () => {
    expect(await checkComponent(consumer, bundle())).toBeUndefined()
    expect(await checkLibrary(library, bundle())).toBeUndefined()
  })

  it.each([
    ['sockets', "const tcp = imports['wasi:sockets/tcp']", 'wasi:sockets/tcp'],
    ['the file system', "const fs = imports['wasi:filesystem/types']", 'wasi:filesystem/types'],
    ['the command line', "const env = imports['wasi:cli/environment']", 'wasi:cli/environment'],
    ['http', "const out = imports['wasi:http/outgoing-handler']", 'wasi:http/outgoing-handler'],
    ['a code of the browser', "const use = imports['orivon:integration/uses']", 'orivon:integration/uses']
  ])('refuses a library whose glue was edited by hand to ask for %s, naming the interface and the file', async (_label, line, name) => {
    const refusal = await checkLibrary(library, bundle(edited(LIBRARY_GLUE_PATH, line)))
    expect(refusal).toMatchObject({ code: 'glue-refused' })
    expect(refusal?.words).toContain(name)
    expect(refusal?.words).toContain(LIBRARY_GLUE_PATH)
  })

  it('refuses a library whose glue is larger than a library may ship, which it does not scan', async () => {
    const files: Record<string, Uint8Array> = { ...libraryComponentFiles(), [LIBRARY_GLUE_PATH]: new Uint8Array(8 * 1024 * 1024 + 1) }
    const refusal = await checkLibrary(library, { origin: ORIGIN, read: async (path, limit) => { const bytes = files[path.replace(/^\//, '')]; return bytes !== undefined && bytes.byteLength > limit ? undefined : bytes } })
    expect(refusal).toMatchObject({ code: 'glue-refused' })
    expect(refusal?.words).toContain('larger than a library may ship')
  })

  it('refuses a library whose module is not the file its declaration names', async () => {
    expect(await checkLibrary({ ...library, hash: 'a'.repeat(64) } as Integration, bundle())).toMatchObject({ code: 'module-hash' })
  })

  it('does not look for output beside a library a page uses: a module with no glue is accepted as before', async () => {
    const files = libraryComponentFiles()
    const { 'libs/lib-hash.p2/lib-hash.js': _glue, ...without } = files
    expect(await checkLibrary(library, bundle(without))).toBeUndefined()
  })
})
