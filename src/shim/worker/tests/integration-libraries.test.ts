import { describe, expect, it } from 'vitest'
import { libraryImports } from '../../wasi-p2/imports.js'
import type { Instantiate } from '../../wasi-p2/run.js'
import { linkLibraries } from '../integration-libraries.js'

const CONSUMER = "export async function instantiate (getCoreModule, imports) {\n  const lib = imports['orivon:lib/hash'];\n  t.fnName = 'orivon:lib/hash@0.1.0#sha256';\n}"
const LIBRARY_GLUE = 'export async function instantiate (getCoreModule, imports) {}'
const AVAILABLE = { 'lib.hash@0.1.0': { glue: 'https://site.example/libs/hash.p2/hash.js', base: 'https://site.example/libs/hash.p2/' } }
const CALLER = {
  'wasi:cli/environment': { getEnvironment: () => [] },
  'wasi:filesystem/preopens': { getDirectories: () => [] },
  'wasi:sockets/tcp': {},
  'wasi:clocks/monotonic-clock': { now: () => 0n },
  'wasi:random/random': { getRandomBytes: () => new Uint8Array(0) },
  'wasi:io/error': { Error: class {} },
  'orivon:integration/uses': { call: async () => ({}) }
}

interface Seen { fetched: string[], compiled: string[], imports: Array<Record<string, Record<string, unknown>>> }

function deps (texts: Record<string, string>, instantiate: Instantiate): { seen: Seen, deps: Parameters<typeof linkLibraries>[2] } {
  const seen: Seen = { fetched: [], compiled: [], imports: [] }
  return {
    seen,
    deps: {
      wasm: { compile: async (bytes: BufferSource) => { seen.compiled.push(String((bytes as ArrayBuffer).byteLength)); return {} as WebAssembly.Module } } as unknown as typeof WebAssembly,
      fetchText: async (url) => { seen.fetched.push(url); return texts[url] ?? '' },
      fetchBytes: async () => new ArrayBuffer(3),
      loadGlue: async () => async (getCoreModule, imports) => {
        seen.imports.push(imports as Record<string, Record<string, unknown>>)
        await getCoreModule('hash.core.wasm')
        return await instantiate(getCoreModule, imports)
      }
    }
  }
}

const exportsOf = (members: Record<string, unknown>): Instantiate => async () => ({ 'orivon:lib/hash@0.1.0': members })
const glueOf = (text = LIBRARY_GLUE): Record<string, string> => ({ [AVAILABLE['lib.hash@0.1.0'].glue]: text })

describe('linking the libraries a component imports', () => {
  it('links nothing, and fetches nothing, for glue that imports no library', async () => {
    const { seen, deps: given } = deps({}, exportsOf({}))
    expect(await linkLibraries('export async function instantiate () {}', AVAILABLE, given, CALLER)).toEqual({})
    expect(seen.fetched).toEqual([])
  })

  it('hands what the library exports to the component as the import of that name, under its bare and its versioned key', async () => {
    const sha256 = (data: Uint8Array): Uint8Array => data
    const { seen, deps: given } = deps(glueOf(), exportsOf({ sha256 }))
    const linked = await linkLibraries(CONSUMER, AVAILABLE, given, CALLER)
    expect(Object.keys(linked).sort()).toEqual(['orivon:lib/hash', 'orivon:lib/hash@0.1.0'])
    const input = new Uint8Array([1, 2])
    expect((linked['orivon:lib/hash']?.sha256 as typeof sha256)(input)).toBe(input)
    expect(linked['orivon:lib/hash']).toBe(linked['orivon:lib/hash@0.1.0'])
    expect(seen.compiled).toEqual(['3'])
  })

  it('gives the library the harmless part of what the caller holds and nothing the caller was given beyond it', async () => {
    const { seen, deps: given } = deps(glueOf(), exportsOf({}))
    await linkLibraries(CONSUMER, AVAILABLE, given, CALLER)
    const [given1] = seen.imports
    expect(given1).toEqual(libraryImports(CALLER))
    expect(Object.keys(given1 ?? {}).sort()).toEqual(['wasi:clocks/monotonic-clock', 'wasi:io/error', 'wasi:random/random'])
    for (const name of Object.keys(given1 ?? {})) expect(given1?.[name]).toBe(CALLER[name as keyof typeof CALLER])
  })

  it('refuses a library the site does not declare, naming it, and one it declares only under another version', async () => {
    const { deps: given } = deps(glueOf(), exportsOf({}))
    await expect(linkLibraries(CONSUMER, {}, given, CALLER)).rejects.toThrow(/lib\.hash@0\.1\.0.*declares no library/)
    await expect(linkLibraries(CONSUMER, { 'lib.hash@0.2.0': AVAILABLE['lib.hash@0.1.0'] }, given, CALLER)).rejects.toThrow(/lib\.hash@0\.1\.0/)
    await expect(linkLibraries(CONSUMER, Object.create({ 'lib.hash@0.1.0': AVAILABLE['lib.hash@0.1.0'] }) as typeof AVAILABLE, given, CALLER)).rejects.toThrow(/declares no library/)
  })

  it.each([
    ['sockets', "  const tcp = imports['wasi:sockets/tcp'];", 'wasi:sockets/tcp'],
    ['the file system', "  t.fnName = 'wasi:filesystem/types@0.2.12#[method]descriptor.read';", 'wasi:filesystem/types'],
    ['the command line', "  const env = imports['wasi:cli/environment'];", 'wasi:cli/environment'],
    ['http', "  const out = imports['wasi:http/outgoing-handler'];", 'wasi:http/outgoing-handler'],
    ['a code of the browser', "  const use = imports['orivon:integration/uses'];", 'orivon:integration/uses']
  ])('refuses a library whose glue asks for %s, and never instantiates it', async (_label, line, name) => {
    const { seen, deps: given } = deps(glueOf(`export async function instantiate (getCoreModule, imports) {\n${line}\n}`), exportsOf({}))
    await expect(linkLibraries(CONSUMER, AVAILABLE, given, CALLER)).rejects.toThrow(new RegExp(`lib\\.hash@0\\.1\\.0.*${name.replace(/[/:]/g, '.')}`))
    expect(seen.imports).toEqual([])
  })

  it('refuses glue that is not jco\'s instantiation output', async () => {
    const { deps: given } = deps(glueOf('<!doctype html><title>not found</title>'), exportsOf({}))
    await expect(linkLibraries(CONSUMER, AVAILABLE, given, CALLER)).rejects.toThrow(/not the output of jco/)
  })

  it('refuses a library that lowers an import this host answers later as one it answers now', async () => {
    const { deps: given } = deps(glueOf(`${LIBRARY_GLUE}\nt.fnName = 'wasi:io/poll@0.2.12#poll';`), exportsOf({}))
    await expect(linkLibraries(CONSUMER, AVAILABLE, given, CALLER)).rejects.toThrow(/wasi:io\/poll#poll synchronously/)
  })

  it('refuses a library that does not export the interface the component imports, and one whose function would answer later', async () => {
    const none = deps(glueOf(), async () => ({}))
    await expect(linkLibraries(CONSUMER, AVAILABLE, none.deps, CALLER)).rejects.toThrow(/does not export orivon:lib\/hash/)
    const later = deps(glueOf(), exportsOf({ sha256: async () => new Uint8Array(0) }))
    await expect(linkLibraries(CONSUMER, AVAILABLE, later.deps, CALLER)).rejects.toThrow(/asynchronous/)
  })

  it('instantiates a library once for each id the glue imports, however often it names it', async () => {
    const { seen, deps: given } = deps(glueOf(), exportsOf({}))
    await linkLibraries(`${CONSUMER}\n${CONSUMER}`, AVAILABLE, given, CALLER)
    expect(seen.imports).toHaveLength(1)
  })
})
