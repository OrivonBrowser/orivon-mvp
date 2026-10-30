import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import esbuild from 'esbuild'
import { existsSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildAliasEntries } from '../../module-map.js'
import { VIRTUAL_ROOT } from '../../virtual-root.js'
import { browserRule, orivonShimPlugin, packageOf, shimAssets, sqliteLibraryDeclaration, virtualRoot } from '../esbuild-plugin.js'

const PLUGIN_PATH = fileURLToPath(new URL('../esbuild-plugin.ts', import.meta.url))
let dir = ''

beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'orivon-plugin-')) })
afterAll(() => { rmSync(dir, { recursive: true, force: true }) })

async function bundle (source: string, platform: 'node' | 'browser' = 'node'): Promise<{ text: string, inputs: string[] }> {
  const entry = join(dir, `entry-${Math.random().toString(36).slice(2)}.js`)
  writeFileSync(entry, source)
  const built = await esbuild.build({
    entryPoints: [entry], bundle: true, platform, format: 'esm', write: false, metafile: true, logLevel: 'silent',
    plugins: [orivonShimPlugin()], nodePaths: [fileURLToPath(new URL('../../../../node_modules', import.meta.url))]
  })
  return { text: built.outputFiles[0]?.text ?? '', inputs: Object.keys(built.metafile.inputs) }
}

describe('orivonShimPlugin', () => {
  it('exports the virtual root', () => {
    expect(virtualRoot).toBe(VIRTUAL_ROOT)
  })

  it('resolves every ready row, bare and node:-prefixed, into this checkout', async () => {
    const entries = buildAliasEntries()
    const source = entries.flatMap((entry, i) => [...(entry.prefixOnly === true ? [] : [`import * as a${i} from '${entry.specifier}'`]), `import * as b${i} from 'node:${entry.specifier}'`, `globalThis.x${i} = [${entry.prefixOnly === true ? '' : `a${i}, `}b${i}]`]).join('\n')
    const { inputs } = await bundle(source)
    const shim = fileURLToPath(new URL('../../', import.meta.url))
    for (const entry of entries.filter((e) => e.kind === 'local')) {
      const file = join(shim, entry.implementation.replace(/\.js$/, '.ts'))
      expect(inputs.some((input) => file.endsWith(join(input))), entry.specifier).toBe(true)
    }
    for (const entry of entries.filter((e) => e.kind === 'package')) {
      expect(inputs.some((input) => input.includes(`node_modules/${entry.implementation}/`)), entry.specifier).toBe(true)
    }
  }, 60_000)

  it('resolves a package row named like a builtin (events) to the npm package under platform node', async () => {
    const { inputs } = await bundle("import E from 'events'\nglobalThis.E = E")
    expect(inputs.some((input) => input.includes('node_modules/events/'))).toBe(true)
  })

  it('hands a bundled CommonJS require() of a module that is itself a function (assert) that function, not the namespace', async () => {
    const { text } = await bundle("const assert = require('assert')\nconsole.log(JSON.stringify([typeof assert, typeof assert.strictEqual, typeof assert.AssertionError]))\nassert(true, 'fine')")
    const file = join(dir, 'require-assert.mjs')
    writeFileSync(file, text)
    const result = spawnNode(file)
    expect(result.stderr).toBe('')
    expect(JSON.parse(result.stdout)).toEqual(['function', 'function', 'function'])
  })

  it('hands a bundled CommonJS require() of a module object the default export itself, so require(process) is the global and writes to it stick', async () => {
    const { text } = await bundle("const p = require('process')\nconst os = require('os')\np.exitCode = 2\nconsole.log(JSON.stringify([p === process, globalThis.process.exitCode, require('process') === p, typeof os.hostname]))")
    const file = join(dir, 'require-process.mjs')
    writeFileSync(file, text)
    const result = spawnNode(file)
    expect(result.stderr).toBe('')
    expect(JSON.parse(result.stdout)).toEqual([true, 2, true, 'function'])
  })

  it('does not capture a subpath', async () => {
    writeFileSync(join(dir, 'sub.js'), 'export default 1')
    const { text } = await bundle(`import x from './sub.js'\nglobalThis.x = x`)
    expect(text).toContain('1')
  })

  it('fails on an unmapped builtin, naming the specifier and the importer', async () => {
    const entry = join(dir, 'unmapped.js')
    writeFileSync(entry, "import 'cluster'\nimport 'node:sea'\n")
    const error = await esbuild.build({ entryPoints: [entry], bundle: true, platform: 'node', write: false, logLevel: 'silent', plugins: [orivonShimPlugin()] }).then(() => undefined, (e: esbuild.BuildFailure) => e)
    const texts = error?.errors.map((e) => e.text) ?? []
    expect(texts.some((t) => t.includes("'cluster'") && t.includes(entry))).toBe(true)
    expect(texts.some((t) => t.includes("'node:sea'"))).toBe(true)
  })

  it('registers no onLoad, so a port can add its own', async () => {
    const seen: string[] = []
    await esbuild.build({
      entryPoints: [join(dir, 'sub.js')], bundle: true, write: false, logLevel: 'silent',
      plugins: [orivonShimPlugin(), { name: 'mine', setup (b) { b.onLoad({ filter: /sub\.js$/ }, () => { seen.push('loaded'); return { contents: 'export default 2', loader: 'js' } }) } }]
    })
    expect(seen).toEqual(['loaded'])
  })

  it('applies a shim dependency\'s browser field under platform node, so crypto works', async () => {
    const entry = join(dir, 'crypto-entry.js')
    writeFileSync(entry, "import crypto from 'crypto'\nimport os from 'os'\nconsole.log(JSON.stringify([crypto.createHash('sha1').update('abc').digest('hex'), crypto.createHmac('sha256', 'k').update('x').digest('hex').length, crypto.randomBytes(8).length]))\n")
    const built = await esbuild.build({ entryPoints: [entry], bundle: true, platform: 'node', format: 'esm', write: false, logLevel: 'silent', plugins: [orivonShimPlugin()] })
    const bundle = join(dir, 'crypto-bundle.mjs')
    writeFileSync(bundle, built.outputFiles[0]?.text ?? '')
    const child = spawnNode(bundle)
    expect(child.status, child.stderr).toBe(0)
    expect(JSON.parse(child.stdout)).toEqual(['a9993e364706816aba3e25717850c26c9cd0d89d', 64, 8])
  }, 60_000)

  it('leaves a devDependency of this checkout on Node semantics', async () => {
    const { inputs } = await bundle("import iconv from 'iconv-lite'\nglobalThis.x = iconv")
    expect(inputs.some((input) => input.endsWith('iconv-lite/lib/extend-node.js'))).toBe(true)
  })

  it('words an unmapped builtin exactly as a port parses it', async () => {
    const entry = join(dir, 'exact-wording.js')
    writeFileSync(entry, "import 'cluster'\n")
    const error = await esbuild.build({ entryPoints: [entry], bundle: true, platform: 'node', write: false, logLevel: 'silent', plugins: [orivonShimPlugin()] }).then(() => undefined, (e: esbuild.BuildFailure) => e)
    expect(error?.errors[0]?.text).toBe(`'cluster' is a Node builtin the Orivon shim has no module for (imported from ${entry}); see src/shim/module-map.ts`)
  })

  it('maps node:sqlite and never the bare npm package of that name', async () => {
    const { inputs } = await bundle("import 'node:sqlite'\nimport 'orivon-node-shim/sqlite-ready'")
    expect(inputs.some((input) => input.endsWith('src/shim/sqlite/index.ts'))).toBe(true)
    expect(inputs.some((input) => input.endsWith('src/shim/sqlite/ready.ts'))).toBe(true)
    const entry = join(dir, 'bare-sqlite.js')
    writeFileSync(entry, "import 'sqlite'\n")
    const error = await esbuild.build({ entryPoints: [entry], bundle: true, platform: 'node', write: false, logLevel: 'silent', plugins: [orivonShimPlugin()] }).then(() => undefined, (e: esbuild.BuildFailure) => e)
    expect(error?.errors[0]?.text).toContain('Could not resolve "sqlite"')
  })

  it('maps better-sqlite3 to the shim\'s adapter, and a require() of it is the Database itself', async () => {
    const { inputs } = await bundle("import Database from 'better-sqlite3'\nglobalThis.Database = Database")
    expect(inputs.some((input) => input.endsWith('src/shim/sqlite/better-sqlite3.ts'))).toBe(true)
    expect(inputs.some((input) => input.includes('node_modules/better-sqlite3'))).toBe(false)
    const { text } = await bundle("const Database = require('better-sqlite3')\nconsole.log(JSON.stringify([typeof Database, typeof Database.SqliteError, typeof Database.prototype.prepare]))")
    const file = join(dir, 'require-better-sqlite3.mjs')
    writeFileSync(file, text)
    const result = spawnNode(file)
    expect(result.stderr).toBe('')
    expect(JSON.parse(result.stdout)).toEqual(['function', 'function', 'function'])
  }, 60_000)

  it('bundles the SQLite engine\'s browser build under platform node, and lists the wasm it fetches', async () => {
    const { inputs } = await bundle("import 'orivon-node-shim/sqlite-ready'")
    expect(inputs.some((input) => input.endsWith('@sqlite.org/sqlite-wasm/dist/index.mjs'))).toBe(true)
    expect(inputs.some((input) => input.endsWith('sqlite-wasm/dist/node.mjs'))).toBe(false)
    const assets = shimAssets()
    expect(assets.map((asset) => asset.name)).toEqual(['sqlite3.wasm'])
    expect(existsSync(assets[0]?.path ?? '')).toBe(true)
  })

  it('states the library declaration of sqlite3.wasm for the port\'s manifest: the file\'s own hash, the engine\'s version, the path given', () => {
    const [asset] = shimAssets()
    const hash = createHash('sha256').update(readFileSync(asset?.path ?? '')).digest('hex')
    const version = (JSON.parse(readFileSync(join(fileURLToPath(new URL('../../../../node_modules/@sqlite.org/sqlite-wasm/package.json', import.meta.url))), 'utf8')) as { version: string }).version
    expect(asset?.library).toEqual({ type: 'library', id: 'sqlite3', name: 'SQLite (sqlite3.wasm)', library: `lib.sqlite3@${version}`, module: 'sqlite3.wasm', hash })
    expect(sqliteLibraryDeclaration('dist/sqlite3.wasm')).toEqual({ ...asset?.library, module: 'dist/sqlite3.wasm' })
  })

  it('loads under plain node from another directory', () => {
    mkdirSync(join(dir, 'outside'), { recursive: true })
    const entry = join(dir, 'outside', 'app.js')
    const runner = join(dir, 'outside', 'run.mjs')
    writeFileSync(entry, "import fs from 'node:fs'\nimport net from 'net'\nglobalThis.probe = [fs, net]\n")
    writeFileSync(runner, `
      import { build } from ${JSON.stringify(pathToFileURL(esbuildMain()).href)}
      import { orivonShimPlugin, shimAssets, virtualRoot } from ${JSON.stringify(pathToFileURL(PLUGIN_PATH).href)}
      const built = await build({ entryPoints: [${JSON.stringify(entry)}], bundle: true, platform: 'node', format: 'esm', write: false, metafile: true, logLevel: 'silent', plugins: [orivonShimPlugin()] })
      console.log(JSON.stringify({ virtualRoot, library: shimAssets()[0].library, inputs: Object.keys(built.metafile.inputs).filter((i) => i.includes('src/shim/')) }))
    `)
    const child = spawnNode(runner)
    expect(child.status, child.stderr).toBe(0)
    const out = JSON.parse(child.stdout) as { virtualRoot: string, library: unknown, inputs: string[] }
    expect(out.virtualRoot).toBe(VIRTUAL_ROOT)
    expect(out.library).toEqual(sqliteLibraryDeclaration())
    expect(out.inputs.some((i) => i.endsWith('fs/fs.ts'))).toBe(true)
    expect(out.inputs.some((i) => i.endsWith('net/net.ts'))).toBe(true)
  }, 60_000)
})

function esbuildMain (): string {
  return fileURLToPath(import.meta.resolve('esbuild'))
}

function spawnNode (script: string): { status: number | null, stdout: string, stderr: string } {
  const result = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', script], { encoding: 'utf8', cwd: dir, env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined } })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

describe('a package\'s browser field', () => {
  // packageOf stops at the checkout's node_modules, so the fixture packages live there, apart from the real ones.
  const fixtures = join(fileURLToPath(new URL('../../../../node_modules', import.meta.url)), `.orivon-plugin-fixtures-${Math.random().toString(36).slice(2)}`)
  const write = (path: string, contents: string): void => { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, contents) }
  const info = (name: string, file: string): NonNullable<ReturnType<typeof packageOf>> => {
    const found = packageOf(join(fixtures, name, file))
    if (found === undefined) throw new Error(`no package for ${name}/${file}`)
    return found
  }
  afterAll(() => { rmSync(fixtures, { recursive: true, force: true }) })

  it('maps a main file named as a path, which a string-valued browser field replaces', () => {
    write(join(fixtures, 'path-main', 'package.json'), JSON.stringify({ name: 'path-main', main: 'lib/index.js', browser: 'lib/browser.js' }))
    write(join(fixtures, 'path-main', 'lib', 'index.js'), '')
    write(join(fixtures, 'path-main', 'lib', 'browser.js'), '')
    const found = info('path-main', 'lib/index.js')
    expect(browserRule(found, join(fixtures, 'path-main', 'lib', 'index.js'))).toBe(join(fixtures, 'path-main', 'lib', 'browser.js'))
    expect(browserRule(found, join(fixtures, 'path-main', 'lib', 'other.js'))).toBeUndefined()
  })

  it('reads a key as ./x, x, x.js or a module name, and a value as a path from the package', () => {
    const base = join(fixtures, 'keys')
    write(join(base, 'package.json'), JSON.stringify({
      name: 'keys',
      main: './main',
      browser: { './lib/a.js': './lib/a-browser.js', 'lib/b': 'lib/b-browser.js', './lib/c': false, fs: false, crypto: 'crypto-browserify', './main': './main-browser.js' }
    }))
    for (const file of ['lib/a.js', 'lib/b.js', 'lib/c.js', 'main.js', 'crypto.js']) write(join(base, file), '')
    const found = info('keys', 'main.js')
    const at = (file: string): string => join(base, file)
    expect(browserRule(found, at('lib/a.js'))).toBe(at('lib/a-browser.js'))
    expect(browserRule(found, at('lib/b.js'))).toBe(at('lib/b-browser.js'))
    expect(browserRule(found, at('lib/c.js'))).toBe(false)
    expect(browserRule(found, at('main.js'))).toBe(at('main-browser.js'))
    expect(browserRule(found, 'fs')).toBe(false)
    expect(browserRule(found, 'crypto')).toBe('crypto-browserify')
    expect(browserRule(found, at('crypto.js'))).toBeUndefined()
  })

  it('belongs to the package above a nested package.json that only sets the module type', () => {
    const base = join(fixtures, 'typed')
    write(join(base, 'package.json'), JSON.stringify({ name: 'typed', browser: { './dist/cjs/rng.js': './dist/cjs/rng-browser.js' } }))
    write(join(base, 'dist', 'cjs', 'package.json'), JSON.stringify({ type: 'commonjs' }))
    write(join(base, 'dist', 'cjs', 'rng.js'), '')
    const found = info('typed', 'dist/cjs/rng.js')
    expect(found.dir).toBe(base)
    expect(browserRule(found, join(base, 'dist', 'cjs', 'rng.js'))).toBe(join(base, 'dist', 'cjs', 'rng-browser.js'))
  })
})
