import { describe, expect, it } from 'vitest'
import { libraryGlueRefusal } from '../glue-check.js'
import { componentImports, libraryImports } from '../imports.js'
import { libraryImportsOf } from '../jco-output.js'
import { libraryMembers } from '../run.js'
import { InputStream, OutputStream } from '../io.js'
import { VIRTUAL_ROOT } from '../../virtual-root.js'

const header = 'export async function instantiate (getCoreModule, imports, instantiateCore = WebAssembly.instantiate) {\n'
const trampoline = (name: string): string => `  function trampoline0 () {}\n  trampoline0.fnName = '${name}';\n`

describe('the libraries a component links', () => {
  it('finds each library a consumer\'s glue imports, once, with the id a site declares it under', () => {
    const glue = header + trampoline('orivon:lib/hash@0.1.0#sha256') + "  const lib = imports['orivon:lib/hash'];\n  const other = imports['orivon:lib/codec@1.2.3-rc.1'];\n  trampoline1.fnName = 'orivon:lib/hash@0.1.0#sha256';\n"
    expect(libraryImportsOf(glue)).toEqual([
      { interface: 'orivon:lib/hash', declared: 'lib.hash@0.1.0' },
      { interface: 'orivon:lib/codec', declared: 'lib.codec@1.2.3-rc.1' }
    ])
  })

  it('finds none in glue that links nothing, and none that names a library without a version it could be declared under', () => {
    expect(libraryImportsOf(header + trampoline('orivon:integration/uses@0.1.0#call'))).toEqual([])
    expect(libraryImportsOf(`${header}  const lib = imports['orivon:lib/hash'];\n`)).toEqual([])
  })
})

describe('library glue', () => {
  it.each([
    ['sockets', trampoline('wasi:sockets/tcp@0.2.12#[method]tcp-socket.start-connect'), 'wasi:sockets/tcp'],
    ['the file system', trampoline('wasi:filesystem/types@0.2.12#[method]descriptor.read'), 'wasi:filesystem/types'],
    ['the command line', trampoline('wasi:cli/environment@0.2.12#get-environment'), 'wasi:cli/environment'],
    ['http', trampoline('wasi:http/outgoing-handler@0.2.3#handle'), 'wasi:http/outgoing-handler'],
    ['the codes of the browser', trampoline('orivon:integration/uses@0.1.0#call'), 'orivon:integration/uses'],
    ['a versionless name', `${header}  const tcp = imports['wasi:sockets/tcp'];\n`, 'wasi:sockets/tcp'],
    ['a bare read in instantiate()', `${header}  const { getStdout } = imports["wasi:cli/stdout"];\n`, 'wasi:cli/stdout'],
    ['a template literal', `${header}  const fs = imports[\`wasi:filesystem/preopens\`];\n`, 'wasi:filesystem/preopens']
  ])('is refused when it asks for %s, naming it', (_label, body, name) => {
    const refusal = libraryGlueRefusal(body.startsWith('export') ? body : header + body)
    expect(refusal).toContain(name)
    expect(refusal).toMatch(/library/)
  })

  it('is allowed to name what gives no reach: clocks, randomness, the error and stream types, and nothing at all', () => {
    const glue = header + trampoline('wasi:clocks/monotonic-clock@0.2.12#now') + trampoline('wasi:random/random@0.2.12#get-random-bytes') + trampoline('wasi:io/error@0.2.12#[method]error.to-debug-string') + trampoline('orivon:lib/hash@0.1.0#sha256')
    expect(libraryGlueRefusal(glue)).toBeNull()
    expect(libraryGlueRefusal(header)).toBeNull()
  })
})

describe('what a library is given', () => {
  const caller = componentImports({
    fs: {} as never,
    sockets: { } as never,
    preopens: { '/': VIRTUAL_ROOT },
    args: [],
    env: {},
    stdin: new InputStream(async () => new Uint8Array(0)),
    stdout: new OutputStream(async () => {}),
    stderr: new OutputStream(async () => {})
  })

  it('is the caller\'s clocks, randomness and stream types and nothing else of what the caller holds', () => {
    const given = libraryImports(caller)
    expect(Object.keys(given).sort()).toEqual(Object.keys(caller).filter((name) => /^wasi:(?:io|clocks|random)\//.test(name)).sort())
    expect(Object.keys(given).length).toBeGreaterThan(0)
    for (const name of Object.keys(given)) expect(given[name]).toBe(caller[name])
    expect(Object.keys(caller).some((name) => /^wasi:(?:sockets|filesystem|cli)\//.test(name))).toBe(true)
  })

  it('is nothing that the caller was not given: a caller without clocks passes none', () => {
    expect(libraryImports({ 'wasi:cli/environment': {}, 'wasi:random/random': {} })).toEqual({ 'wasi:random/random': {} })
    expect(libraryImports({})).toEqual({})
  })
})

describe('the functions a library exports', () => {
  const sync = { sha256: (data: Uint8Array): Uint8Array => data }

  it('are handed on as plain functions of the interface, found under its versioned or its bare name', () => {
    expect(libraryMembers({ 'orivon:lib/hash@0.1.0': sync }, 'orivon:lib/hash').sha256).toBeTypeOf('function')
    expect(libraryMembers({ 'orivon:lib/hash': sync }, 'orivon:lib/hash').sha256).toBeTypeOf('function')
    const bound = libraryMembers({ 'orivon:lib/hash': { name: 'x', pick (this: { name: string }) { return this.name } } }, 'orivon:lib/hash')
    expect((bound.pick as () => string)()).toBe('x')
  })

  it('are refused when the interface is missing, or a function would answer later: a library suspends nowhere', () => {
    expect(() => libraryMembers({}, 'orivon:lib/hash')).toThrow(/does not export orivon:lib\/hash/)
    expect(() => libraryMembers({ 'orivon:lib/hash': { sha256: async () => new Uint8Array(0) } }, 'orivon:lib/hash')).toThrow(/asynchronous/)
  })
})
