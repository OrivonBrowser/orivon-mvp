// Bundled against the shim by ./e2e-node-module.test.ts into the fixture app's page script, served as an ES module so that
// `import.meta.url` is the page's own address: what a program counts on from `module` in a bundled app page. `createRequire`
// and a `require` of the app's CommonJS files, of a package folder with `exports` and `imports`, and of a path the app does not
// own; `require.resolve` with `paths`; `findPackageJSON`; `Module._load` and `require.cache`; the `MODULE_NOT_FOUND` error;
// `registerHooks`; `stripTypeScriptTypes`; and `SourceMap`. The page first writes its own CommonJS files into the app's files,
// which is where the loader reads them from; the cases run in three pages (`run`, `packages` and `resolve`), each at an origin of its
// own and writing only the files its cases use, because the broker gives each origin a budget of file calls. Each step returns its own error rather than throwing, so a red test names the call
// that failed. Run under Node 24 itself this file gives the same answers to every case but the ones the spec marks Orivon's (an
// ES module through `require`, a path outside the app's files, `createRequire` of the page's own address and of another
// address): the folder the files sit in is written `/`, the page's own file `/page.js` and the file outside the app's files
// `<outside>/outside.cjs` in every answer.

import { mkdirSync, writeFileSync } from 'fs'
import { dirname } from 'path'
import process from 'process'
import { fileURLToPath, pathToFileURL } from 'url'
import Module, { SourceMap, createRequire, findPackageJSON, registerHooks, stripTypeScriptTypes } from 'module'

/** What a step answered, or why it threw: `String(error)` carries the error's name and message. */
type Outcome<T> = T | { error: string }

/** What a refused call threw, as far as a program tells one failure from another. */
interface Failure {
  readonly name: string
  readonly code: string | undefined
  readonly message: string
  readonly requireStack?: string[]
}

/** What a call that Node answers and Orivon refuses gave back, or what it threw. */
type Settled = { returned: unknown } | { thrown: Failure }

export interface ModuleResults {
  /** `require` of an app file: its exports, its `module`, the cache, extensions and folders, JSON, a file that throws, and the error of a file that needs one that is missing. */
  readonly loading?: Outcome<{
    plain: unknown
    sameObject: boolean
    evaluations: number
    extensionless: boolean
    json: unknown
    folderIndex: unknown
    folderMain: unknown
    resolved: string
    thrown: unknown
    notFound: Failure
    nestedNotFound: Failure
  }>
  /** A package folder: `exports` by condition and pattern, a `null` target, `imports`, the package's own name, and what each refusal says. */
  readonly packages?: Outcome<{
    main: unknown
    mainChildren: string[]
    feature: unknown
    ordered: unknown
    tool: unknown
    version: unknown
    resolved: Record<string, string>
    notExported: Failure
    nullTarget: Failure
    badImport: Failure
    notInstalled: Failure
  }>
  /** `require.resolve` with `paths`, and `require.resolve.paths`. */
  readonly resolving?: Outcome<{
    bare: string
    relative: string
    firstPathLacksIt: string
    withoutPaths: Failure
    wrongPaths: Failure
    builtin: string
    builtinPaths: unknown
    request: Failure
  }>
  /** `module.findPackageJSON` from a bare name, a relative path, a URL and a package's own file. */
  readonly packageJson?: Outcome<{
    bare: unknown
    relative: unknown
    byUrl: unknown
    nested: unknown
    unresolvable: Failure
    badSpecifier: string
  }>
  /** `Module._load` of a file and its entry in `require.cache`, deleting the entry, and a function put over `_load`. */
  readonly loadAndCache?: Outcome<{
    loaded: unknown
    cached: { id: unknown, filename: unknown, path: unknown, loaded: unknown, sameExports: boolean, paths: unknown, isModule: boolean, sameCache: boolean }
    evaluationsAfterLoad: number
    againIsCached: boolean
    evaluationsAfterEviction: number
    reloadedIsNew: boolean
    replaced: { requests: unknown, result: unknown }
    restored: boolean
  }>
  /** `registerHooks`: a resolve hook and a load hook that a later `require` meets, the order of two, what `deregister` takes away, and the check of what a hook may be. */
  readonly hooks?: Outcome<{
    resolved: unknown
    loaded: unknown
    log: unknown
    order: string[]
    afterDeregister: { templated: unknown, virtual: Failure }
    refused: { resolveNotFunction: Failure, loadNotFunction: Failure }
  }>
  /** `stripTypeScriptTypes`: the two modes, `sourceMap` and `sourceUrl`, the refusals, and the warning. */
  readonly typescript?: Outcome<{
    strip: string
    transform: string
    withMap: string
    withUrl: string
    enumInStripMode: Failure
    invalid: Failure
    badCode: Failure
    badMode: Failure
    warnings: string[]
  }>
  /** `new SourceMap(payload)`: `payload`, `findEntry` and `findOrigin`. */
  readonly sourceMap?: Outcome<{
    payload: unknown
    entries: unknown[]
    origins: unknown[]
    badPayload: Failure
  }>
  /** A file the app does not own: `require` and `require.resolve` of its path, which must fail without reading it. Orivon's. */
  readonly outside?: Outcome<{
    require: Settled
    resolve: Settled
    viaLoad: Settled
    viaUrl: Settled
    evaluated: boolean
  }>
  /** An ES module through `require`, and `createRequire`'s arguments. Orivon's. */
  readonly refusals?: Outcome<{
    viaImportMetaUrl: Settled
    esModule: Settled
    badArgument: Failure
    relativeArgument: Failure
    fromAddress: Settled
  }>
  readonly error?: string
}

const globals = globalThis as unknown as { moduleE2eCounts?: Record<string, number>, moduleE2eOutsidePath?: string, moduleE2eOutsideEvaluated?: boolean }
const here = import.meta.url
const onNode = here.startsWith('file:')
/** The folder the app's files sit in: the app's own folder (`process.cwd()`), or under Node the folder this file is in. */
const root = onNode ? `${dirname(fileURLToPath(here))}/` : `${process.cwd()}/`
/** This file as the loader names it. */
const pagePath = onNode ? fileURLToPath(here) : new URL(here).pathname

/** A `require` of a file that sits in the app's folder, the way a library that holds a path of its own makes one. */
function requireFromApp (): ReturnType<typeof createRequire> {
  return createRequire(`${root}page.js`)
}

/** A value as JSON with the folder of the files written as `/` and the page's own file as `/page.js`: Node's answers (a folder of its own) and the app's (its root) then read the same. */
function settle<T> (value: T): T {
  const text = JSON.stringify(value)
  if (text === undefined) return value
  const outsidePath = globals.moduleE2eOutsidePath
  // The path as a file URL, as JSON writes it (a Windows path has backslashes, which JSON escapes) and as it is.
  const spellings = outsidePath === undefined ? [] : [[pathToFileURL(outsidePath).href, 'file://<outside>/outside.cjs'], [JSON.stringify(outsidePath).slice(1, -1), '<outside>/outside.cjs'], [outsidePath, '<outside>/outside.cjs']] as const
  const named = spellings.reduce((seen, [spelling, name]) => seen.split(spelling).join(name), text)
  return JSON.parse(named.split(pagePath).join('/page.js').split(root).join('/')) as T
}

async function attempt<T> (step: () => T | Promise<T>): Promise<Outcome<T>> {
  try { return await step() } catch (error) { return { error: String((error as Error)?.stack ?? error) } }
}

function failure (error: unknown): Failure {
  const thrown = error as { name: string, code?: string, message: string, requireStack?: string[] }
  return settle({ name: thrown.name, code: thrown.code, message: thrown.message, ...(thrown.requireStack === undefined ? {} : { requireStack: thrown.requireStack }) })
}

/** What `call` throws: the case fails when it throws nothing. */
function thrownBy (call: () => unknown): Failure {
  try { call() } catch (error) { return failure(error) }
  throw new Error('the call did not throw')
}

/** What `call` gave back, or what it threw: a case that must tell a throw from a value. */
function outcomeOf (call: () => unknown): Settled {
  try { return settle({ returned: call() }) } catch (error) { return { thrown: failure(error) } }
}

/** What the loader keeps beside `require`: how many times each file ran. */
const counts: Record<string, number> = { plain: 0, throws: 0, loaded: 0, outside: 0 }
globals.moduleE2eCounts = counts

/** The app's own CommonJS files, from the root of the app's files. */
const FILES: Record<string, string> = {
  'package.json': '{ "name": "module-e2e-app", "version": "1.0.0", "private": true }',
  'app/plain.js': [
    'globalThis.moduleE2eCounts.plain++',
    'exports.value = 42',
    'exports.filename = __filename',
    'exports.dirname = __dirname',
    'exports.id = module.id',
    'exports.loadedWhileRunning = module.loaded',
    'exports.isMain = require.main === module',
    'exports.requireIsFunction = typeof require'
  ].join('\n'),
  'app/data.json': '{ "name": "data", "list": [1, 2, 3] }',
  'app/folder/index.js': "module.exports = 'folder index'",
  'app/with-main/package.json': '{ "name": "with-main", "main": "./lib/start.js" }',
  'app/with-main/lib/start.js': "module.exports = 'main of with-main'",
  'app/needs-missing.js': "require('./does-not-exist')",
  'app/throws.js': "globalThis.moduleE2eCounts.throws++\nthrow new RangeError('thrown while loading')",
  'app/loaded.js': 'globalThis.moduleE2eCounts.loaded++\nmodule.exports = { n: globalThis.moduleE2eCounts.loaded }',
  'app/esm.mjs': 'export const answer = 42',
  'app/answer.js': "module.exports = 'answer from a file'",
  'app/templated.js': "module.exports = 'hello __WHO__'",
  'app/templated-again.js': "module.exports = 'again __WHO__'",
  'app/ordered.js': "module.exports = 'ordered'",
  'node_modules/fancy/package.json': JSON.stringify({
    name: 'fancy',
    version: '2.0.0',
    exports: {
      '.': { import: './lib/main.mjs', require: './lib/main.js', default: './lib/main.js' },
      './feature': { browser: './lib/feature-browser.js', node: './lib/feature-node.js', default: './lib/feature-default.js' },
      './ordered': { require: './lib/ordered-require.js', node: './lib/ordered-node.js' },
      './tools/*': './lib/tools/*.js',
      './tools/private/*': null,
      './bad-import': './lib/bad-import.js',
      './package.json': './package.json'
    },
    imports: {
      '#dep': { node: './lib/dep-node.js', default: './lib/dep-default.js' },
      '#util/*': './lib/util/*.js'
    }
  }),
  'node_modules/fancy/lib/main.js': [
    'module.exports = {',
    "  name: 'fancy main',",
    "  dep: require('#dep'),",
    "  shout: require('#util/shout')('hi'),",
    "  viaOwnName: require('fancy/feature'),",
    "  tool: require('fancy/tools/hammer')",
    '}'
  ].join('\n'),
  'node_modules/fancy/lib/main.mjs': "export default 'esm main'",
  'node_modules/fancy/lib/feature-node.js': "module.exports = 'feature for node'",
  'node_modules/fancy/lib/feature-browser.js': "module.exports = 'feature for a browser'",
  'node_modules/fancy/lib/feature-default.js': "module.exports = 'feature by default'",
  'node_modules/fancy/lib/ordered-require.js': "module.exports = 'the require condition came first'",
  'node_modules/fancy/lib/ordered-node.js': "module.exports = 'the node condition came first'",
  'node_modules/fancy/lib/dep-node.js': "module.exports = 'dep for node'",
  'node_modules/fancy/lib/dep-default.js': "module.exports = 'dep by default'",
  'node_modules/fancy/lib/util/shout.js': 'module.exports = (text) => text.toUpperCase() + "!"',
  'node_modules/fancy/lib/tools/hammer.js': "module.exports = 'tool hammer'",
  'node_modules/fancy/lib/tools/private/secret.js': "module.exports = 'tool secret'",
  'node_modules/fancy/lib/hidden.js': "module.exports = 'hidden'",
  'node_modules/fancy/lib/bad-import.js': "require('#nope')",
  'vendor/node_modules/helper/index.js': "module.exports = 'helper in vendor'"
}

/** Writes the files of `FILES` that are one of `wanted`, or in a folder of it (a name that ends in `/`), making each folder once. */
function writeFiles (wanted: readonly string[]): void {
  const made = new Set<string>()
  for (const [path, text] of Object.entries(FILES)) {
    if (!wanted.some((name) => name.endsWith('/') ? path.startsWith(name) : path === name)) continue
    const folder = dirname(`${root}${path}`)
    if (!made.has(folder)) mkdirSync(folder, { recursive: true })
    made.add(folder)
    writeFileSync(`${root}${path}`, text)
  }
}

/** The members of `Module` a library replaces that the types of `module` leave out. */
interface LoaderInternals {
  _load: (request: string, parent?: unknown, isMain?: boolean) => unknown
  _cache: Record<string, { id: string, filename: string, path: string, loaded: boolean, exports: unknown, paths: string[], children: Array<{ id: string }> } | undefined>
}
const loader = Module as unknown as LoaderInternals

function loading (): NonNullable<ModuleResults['loading']> {
  const require = requireFromApp()
  const plain = require('./app/plain.js') as unknown
  const sameObject = require('./app/plain.js') === plain
  const thrown = failure(thrownBy(() => require('./app/throws.js')))
  const thrownAgain = failure(thrownBy(() => require('./app/throws.js')))
  return settle({
    plain,
    sameObject,
    evaluations: counts.plain as number,
    extensionless: require('./app/plain') === plain,
    json: require('./app/data.json') as unknown,
    folderIndex: require('./app/folder') as unknown,
    folderMain: require('./app/with-main') as unknown,
    resolved: require.resolve('./app/plain'),
    thrown: { first: thrown, second: thrownAgain, evaluations: counts.throws, stillCached: `${root}app/throws.js` in require.cache },
    notFound: thrownBy(() => require('./missing-file')),
    nestedNotFound: thrownBy(() => require('./app/needs-missing.js'))
  })
}

function packages (): NonNullable<ModuleResults['packages']> {
  const require = requireFromApp()
  const main = require('fancy') as unknown
  const mainModule = loader._cache[require.resolve('fancy')]
  return settle({
    main,
    mainChildren: (mainModule?.children ?? []).map((child) => child.id),
    feature: require('fancy/feature') as unknown,
    ordered: require('fancy/ordered') as unknown,
    tool: require('fancy/tools/hammer') as unknown,
    version: (require('fancy/package.json') as { version: unknown }).version,
    resolved: { main: require.resolve('fancy'), feature: require.resolve('fancy/feature'), tool: require.resolve('fancy/tools/hammer'), json: require.resolve('fancy/package.json') },
    notExported: thrownBy(() => require('fancy/hidden')),
    nullTarget: thrownBy(() => require('fancy/tools/private/secret')),
    badImport: thrownBy(() => require('fancy/bad-import')),
    notInstalled: thrownBy(() => require('not-installed-anywhere'))
  })
}

function resolving (): NonNullable<ModuleResults['resolving']> {
  const require = requireFromApp()
  return settle({
    bare: require.resolve('helper', { paths: [`${root}vendor`] }),
    relative: require.resolve('./plain', { paths: [`${root}app`] }),
    firstPathLacksIt: require.resolve('helper', { paths: [`${root}app`, `${root}vendor`] }),
    withoutPaths: thrownBy(() => require.resolve('helper')),
    wrongPaths: thrownBy(() => require.resolve('helper', { paths: [`${root}app`] })),
    builtin: require.resolve('node:path'),
    builtinPaths: require.resolve.paths('fs'),
    request: thrownBy(() => require.resolve(5 as unknown as string))
  })
}

function packageJson (): NonNullable<ModuleResults['packageJson']> {
  return settle({
    bare: findPackageJSON('fancy', `${root}page.js`),
    relative: findPackageJSON('./plain.js', pathToFileURL(`${root}app/x.js`).href),
    byUrl: findPackageJSON(pathToFileURL(`${root}node_modules/fancy/lib/main.js`)),
    nested: findPackageJSON('./lib/start.js', `${root}app/with-main/x.js`),
    unresolvable: thrownBy(() => findPackageJSON('nothing-is-installed', `${root}page.js`)),
    // The class is all that is compared: the message and code come from the URL parser of the engine.
    badSpecifier: thrownBy(() => findPackageJSON(5 as unknown as string)).name
  })
}

function loadAndCache (): NonNullable<ModuleResults['loadAndCache']> {
  const require = requireFromApp()
  const file = `${root}app/loaded.js`
  const loaded = loader._load(file) as { n: number }
  const entry = loader._cache[file]
  const cached = {
    id: entry?.id,
    filename: entry?.filename,
    path: entry?.path,
    loaded: entry?.loaded,
    sameExports: entry?.exports === loaded,
    paths: (entry?.paths ?? []).slice(0, 2),
    isModule: entry instanceof Module,
    sameCache: require.cache === (Module as unknown as { _cache: unknown })._cache
  }
  const evaluationsAfterLoad = counts.loaded as number
  const againIsCached = loader._load(file) === loaded
  // Deleting the entry makes the next `require` read the file again.
  delete loader._cache[file]
  const reloaded = require('./app/loaded.js') as { n: number }
  const evaluationsAfterEviction = counts.loaded as number
  // A function put over `_load` is what every later `require` calls, as `require-in-the-middle` does.
  const original = loader._load
  const requests: unknown[] = []
  loader._load = function (this: unknown, request: string, ...rest: unknown[]) {
    requests.push(request)
    return (original as (...args: unknown[]) => unknown).call(this, request, ...rest)
  } as typeof original
  let result: unknown
  try { result = [require('./app/data.json'), require('./app/loaded.js') === reloaded] } finally { loader._load = original }
  return settle({
    loaded,
    cached,
    evaluationsAfterLoad,
    againIsCached,
    evaluationsAfterEviction,
    reloadedIsNew: reloaded !== loaded,
    replaced: { requests, result },
    restored: loader._load === original
  })
}

function hooks (): NonNullable<ModuleResults['hooks']> {
  const require = requireFromApp()
  const log: unknown[] = []
  const order: string[] = []
  const inner = registerHooks({
    resolve (specifier, context, nextResolve) {
      log.push({ resolve: specifier, parent: context.parentURL, conditions: [...(context.conditions ?? [])] })
      if (specifier.startsWith('virtual:')) return { url: pathToFileURL(`${root}app/answer.js`).href, shortCircuit: true }
      return nextResolve(specifier, context)
    },
    load (url, context, nextLoad) {
      order.push('inner')
      const result = nextLoad(url, context)
      log.push({ load: url, format: result.format, hasSource: result.source !== undefined && result.source !== null })
      if (url.endsWith('/app/templated.js') || url.endsWith('/app/templated-again.js')) {
        return { ...result, source: String(result.source).replace('__WHO__', 'the inner hook') }
      }
      return result
    }
  })
  const outer = registerHooks({
    load (url, context, nextLoad) {
      order.push('outer')
      const result = nextLoad(url, context)
      if (url.endsWith('/app/templated-again.js')) return { ...result, source: String(result.source).replace('again', 'outer') }
      return result
    }
  })
  const resolved = require('virtual:answer') as unknown
  const loaded = [require('./app/templated.js') as unknown, require('./app/templated-again.js') as unknown]
  outer.deregister()
  inner.deregister()
  order.push('deregistered')
  // A request the loader answered once is answered from what it kept, hooks or none, and a file it holds meets no hook: the entry is dropped to make it read the file again, and a request not made before shows what the hooks changed.
  delete loader._cache[`${root}app/templated.js`]
  const afterDeregister = { templated: require('./app/templated.js') as unknown, virtual: thrownBy(() => require('virtual:later')) }
  return settle({
    resolved,
    loaded,
    log,
    order: order.filter((name, index) => name !== order[index - 1]),
    afterDeregister,
    refused: {
      resolveNotFunction: thrownBy(() => registerHooks({ resolve: 5 as unknown as () => never })),
      loadNotFunction: thrownBy(() => registerHooks({ load: 'x' as unknown as () => never }))
    }
  })
}

const STRIP_SOURCE = 'interface Point { x: number, y: number }\nconst origin: Point = { x: 0, y: 0 }\nfunction add<T extends number> (a: T, b: T): number { return a + b }\nexport type Alias = Point | null\nexport { add, origin }\n'
const TRANSFORM_SOURCE = 'enum Direction { Up, Down }\nnamespace Shapes { export const sides = 4 }\nclass Box { constructor (private readonly size: number) {} }\nexport { Direction, Shapes, Box }\n'

async function typescript (): Promise<NonNullable<ModuleResults['typescript']>> {
  const warnings: string[] = []
  const listener = (warning: Error): void => { warnings.push(`${warning.name}: ${warning.message}`) }
  process.on('warning', listener)
  try {
    const strip = stripTypeScriptTypes(STRIP_SOURCE)
    const transform = stripTypeScriptTypes(TRANSFORM_SOURCE, { mode: 'transform' })
    const withMap = stripTypeScriptTypes(TRANSFORM_SOURCE, { mode: 'transform', sourceMap: true })
    const withUrl = stripTypeScriptTypes(STRIP_SOURCE, { mode: 'strip', sourceUrl: 'point.ts' })
    const result = {
      strip,
      transform,
      withMap,
      withUrl,
      enumInStripMode: thrownBy(() => stripTypeScriptTypes(TRANSFORM_SOURCE, { mode: 'strip' })),
      invalid: thrownBy(() => stripTypeScriptTypes('const x: = ;')),
      badCode: thrownBy(() => stripTypeScriptTypes(5 as unknown as string)),
      badMode: thrownBy(() => stripTypeScriptTypes('const x = 1', { mode: 'both' as unknown as 'strip' }))
    }
    // A warning is emitted on a later tick.
    await new Promise((resolve) => setTimeout(resolve, 20))
    return { ...result, warnings }
  } finally {
    process.off('warning', listener)
  }
}

/** A source map of two generated lines over two sources, written out: the segments are `[column, source, line, column, name]`. */
const MAP_PAYLOAD = {
  version: 3,
  file: 'out.js',
  sourceRoot: '',
  sources: ['src/a.ts', 'src/b.ts'],
  sourcesContent: ['const alpha = 1\n', 'const beta = 2\n'],
  names: ['alpha', 'beta'],
  mappings: 'AAAA,MAAMA,QAAQ;ACAd,MAAMC,OAAO'
}

function sourceMap (): NonNullable<ModuleResults['sourceMap']> {
  const map = new SourceMap(MAP_PAYLOAD)
  return settle({
    payload: map.payload,
    entries: [[0, 0], [0, 3], [0, 6], [0, 40], [1, 0], [1, 6], [2, 0]].map(([line, column]) => map.findEntry(line as number, column as number)),
    origins: [[1, 1], [1, 4], [1, 7], [2, 1], [2, 7], [3, 1]].map(([line, column]) => map.findOrigin(line as number, column as number)),
    badPayload: thrownBy(() => new SourceMap(5 as unknown as typeof MAP_PAYLOAD))
  })
}

/** Whether the file outside the app's files ran: it sets the flag when it does. */
function outsideEvaluated (): boolean {
  return globals.moduleE2eOutsideEvaluated === true
}

function outside (): NonNullable<ModuleResults['outside']> {
  const require = requireFromApp()
  const path = globals.moduleE2eOutsidePath as string
  // The file sets a flag when it runs: one the loader read and evaluated would have set it.
  globals.moduleE2eOutsideEvaluated = false
  return {
    require: outcomeOf(() => require(path)),
    resolve: outcomeOf(() => require.resolve(path)),
    viaLoad: outcomeOf(() => loader._load(path)),
    viaUrl: outcomeOf(() => require(pathToFileURL(path).href)),
    evaluated: outsideEvaluated()
  }
}

function refusals (): NonNullable<ModuleResults['refusals']> {
  const require = requireFromApp()
  return settle({
    // The page's own address names a place outside the app's folder, so a relative `require` from it reaches no file of the app.
    viaImportMetaUrl: outcomeOf(() => (createRequire(import.meta.url)('./app/plain.js') as { value: number }).value),
    esModule: outcomeOf(() => Object.keys(require('./app/esm.mjs') as object)),
    badArgument: thrownBy(() => createRequire(5 as unknown as string)),
    relativeArgument: thrownBy(() => createRequire('app/plain.js')),
    // A page's `import.meta.url` is an address, which Node refuses.
    fromAddress: outcomeOf(() => (createRequire(new URL(`${root}app/`, 'https://app.example').href)('./plain.js') as { value: number }).value)
  })
}

/** The app's own files, the hooks and the cases that read few files. */
async function run (): Promise<ModuleResults> {
  writeFiles(['package.json', 'app/'])
  return {
    loading: await attempt(loading),
    loadAndCache: await attempt(loadAndCache),
    hooks: await attempt(hooks),
    typescript: await attempt(typescript),
    sourceMap: await attempt(sourceMap),
    outside: await attempt(outside),
    refusals: await attempt(refusals)
  }
}

/** The package folder's cases: the resolver looks for each name in many places, so they fill a page's budget by themselves. */
async function runPackages (): Promise<ModuleResults> {
  writeFiles(['package.json', 'node_modules/fancy/'])
  return { packages: await attempt(packages) }
}

/** `require.resolve` with `paths`, and `findPackageJSON`. */
async function runResolve (): Promise<ModuleResults> {
  writeFiles(['package.json', 'app/plain.js', 'app/with-main/', 'node_modules/fancy/package.json', 'node_modules/fancy/lib/main.js', 'vendor/'])
  return { resolving: await attempt(resolving), packageJson: await attempt(packageJson) }
}

/** `step`'s results, or the error that stopped it, as the spec reads them. */
async function reported (step: () => Promise<ModuleResults>): Promise<ModuleResults> {
  try { return await step() } catch (error) { return { error: String((error as Error)?.stack ?? error) } }
}

;(globalThis as unknown as { moduleE2e: Record<'run' | 'packages' | 'resolve', () => Promise<ModuleResults>> }).moduleE2e = {
  run: async () => await reported(run),
  packages: async () => await reported(runPackages),
  resolve: async () => await reported(runResolve)
}
