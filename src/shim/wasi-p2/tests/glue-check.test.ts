import { describe, expect, it } from 'vitest'
import { componentImports } from '../imports.js'
import { glueRefusal, socketInterfacesIn } from '../glue-check.js'

const header = 'export async function instantiate (getCoreModule, imports, instantiateCore = WebAssembly.instantiate) {\n'
const trampoline = (name: string): string => `  function trampoline0 () {}\n  trampoline0.fnName = '${name}';\n`

describe('the interfaces a glue file names', () => {
  it('finds a socket or http interface in a trampoline of jco\'s own output', () => {
    const glue = header + trampoline('wasi:sockets/tcp@0.2.12#[method]tcp-socket.start-connect') + trampoline('wasi:http/outgoing-handler@0.2.3#handle') + trampoline('wasi:io/poll@0.2.12#poll')
    expect(socketInterfacesIn(glue)).toEqual(['wasi:http/outgoing-handler', 'wasi:sockets/tcp'])
  })

  it.each([
    ['a versionless fnName the trampoline pattern does not match', trampoline('wasi:sockets/tcp#connect')],
    ['a fnName line stripped, the import read by name in instantiate()', `${header}  const { Network } = imports['wasi:sockets/network'];\n`],
    ['a bare read of an interface in instantiate()', `${header}  const tcp = imports["wasi:sockets/tcp"];\n`],
    ['a name written in a template literal', `${header}  const tcp = imports[\`wasi:sockets/tcp\`];\n`],
    ['wasi:http read by name', `${header}  const handler = imports['wasi:http/outgoing-handler'];\n`]
  ])('finds one in %s', (_label, glue) => {
    expect(socketInterfacesIn(glue.startsWith('export') ? glue : header + glue).length).toBeGreaterThan(0)
  })

  it('finds none in glue that names only what the host serves', () => {
    const glue = header + trampoline('wasi:io/poll@0.2.12#poll') + trampoline('orivon:integration/uses@0.1.0#call') + "  const { getStdout } = imports['wasi:cli/stdout'];\n"
    expect(socketInterfacesIn(glue)).toEqual([])
  })
})

describe('glueRefusal', () => {
  const sockets = header + trampoline('wasi:sockets/tcp@0.2.12#[method]tcp-socket.start-connect')

  it('refuses glue that imports sockets from a component whose type has no network, naming the interface', () => {
    expect(glueRefusal(sockets, { egress: false })).toMatch(/wasi:sockets\/tcp/)
  })

  it('refuses a versionless or stripped reference as it refuses a trampoline', () => {
    expect(glueRefusal(trampoline('wasi:sockets/tcp#connect'), { egress: false })).not.toBeNull()
    expect(glueRefusal(`${header}  const tcp = imports['wasi:sockets/tcp'];\n`, { egress: false })).not.toBeNull()
  })

  it('lets the glue of a component whose type holds its egress grant name sockets, and still refuses wasi:http', () => {
    expect(glueRefusal(sockets, { egress: true })).toBeNull()
    expect(glueRefusal(header + trampoline('wasi:http/types@0.2.3#fields'), { egress: true })).toMatch(/wasi:http\/types/)
  })

  it('passes glue that names neither', () => {
    expect(glueRefusal(header + trampoline('wasi:io/poll@0.2.12#poll'), { egress: false })).toBeNull()
  })
})

describe('the second belt: glue that evades the check still reaches nothing', () => {
  it('serves no wasi:sockets or wasi:http key when sockets are off', () => {
    const imports = componentImports({ fs: {} as never, sockets: false, preopens: {}, args: [], env: {}, stdin: {} as never, stdout: {} as never, stderr: {} as never })
    expect(Object.keys(imports).filter((key) => key.startsWith('wasi:sockets/') || key.startsWith('wasi:http/'))).toEqual([])
    expect(Object.keys(imports)).toContain('wasi:io/poll')
  })

  it('serves them when a binding is given', () => {
    const imports = componentImports({ fs: {} as never, sockets: { connect: async () => { throw new Error('unused') } } as never, preopens: {}, args: [], env: {}, stdin: {} as never, stdout: {} as never, stderr: {} as never })
    expect(Object.keys(imports)).toContain('wasi:sockets/tcp')
  })
})
