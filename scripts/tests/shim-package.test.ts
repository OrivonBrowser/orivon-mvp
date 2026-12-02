import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { aliasPattern, aliasTarget, buildAliasEntries, isShimSource, shimEsbuild, shimRoot, shimTypeScript } from '../shim-package.js'

type Transform = (this: object, code: string, id: string) => Promise<{ code: string } | null>

const transform = (code: string, id: string): Promise<{ code: string } | null> =>
  (shimTypeScript().transform as unknown as Transform).call({}, code, id)

describe('the installed package', () => {
  it('is found by its name, with the modules a config imports', () => {
    expect(existsSync(join(shimRoot, 'src/shim/module-map.ts'))).toBe(true)
    expect(existsSync(join(shimRoot, 'src/shim/is-shim-source.ts'))).toBe(true)
    expect(buildAliasEntries().length).toBeGreaterThan(0)
    expect(aliasPattern('net').test('node:net')).toBe(true)
    expect(isShimSource(shimRoot, join(shimRoot, 'src/shim/net/net.ts'))).toBe(true)
    expect(isShimSource(shimRoot, join(shimRoot, 'src/shim/net/tests/net.test.ts'))).toBe(false)
  })

  it('stands for a local alias row as a file of its src/shim/, and for a package row as its bare name', () => {
    expect(aliasTarget({ kind: 'local', implementation: './net/net.js' })).toBe(join(shimRoot, 'src/shim/net/net.js'))
    expect(aliasTarget({ kind: 'package', implementation: 'events' })).toBe('events')
  })
})

describe('shimTypeScript', () => {
  const packaged = '/work/orivon/node_modules/@orivon/shim/src/shim/child-process/child.ts'
  const source = 'export class Child { pid: number | undefined; killed = false }\n'

  it('keeps a field the class declares, as the package\'s own tsconfig compiles it', async () => {
    const out = await transform(source, packaged)
    expect(out?.code).toMatch(/^\s*pid;$/m)
    expect(out?.code).toContain('killed = false')
  })

  it('leaves every other file to Vite, and its own pass off the package\'s files', async () => {
    expect(await transform(source, '/work/orivon/src/main/child.ts')).toBeNull()
    expect(await transform(source, '/work/orivon/node_modules/other/src/child.ts')).toBeNull()
    expect(await transform('export {}', '/work/orivon/node_modules/@orivon/shim/src/shim/a.js')).toBeNull()
    const [js, files] = shimEsbuild.exclude
    expect(js?.test('/work/orivon/src/a.js')).toBe(true)
    expect(files?.test(packaged)).toBe(true)
    expect(files?.test('/work/orivon/src/main/child.ts')).toBe(false)
    expect(files?.test('C:\\work\\orivon\\node_modules\\@orivon\\shim\\src\\shim\\child.ts')).toBe(true)
  })
})
