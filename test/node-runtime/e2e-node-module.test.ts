// What a Node program counts on from `module` in a bundled app page: `createRequire` of a file in the app's folder and a
// `require` of the app's own CommonJS files (the page writes them into the app's files first, which is where the loader reads
// them from; they live under `process.cwd()`, and the page's own address, `/page.js`, is outside them), of a
// package folder with `exports` and `imports` (conditions, a pattern, a `null` target, the package's own name), `require.resolve`
// with `paths`, `module.findPackageJSON`, `Module._load` and its cache in `require.cache`, the `MODULE_NOT_FOUND` error with its
// `code` and `requireStack`, `module.registerHooks` with a `resolve` and a `load` hook that a later `require` meets,
// `module.stripTypeScriptTypes` in both modes, and `new module.SourceMap(payload)`. One launch runs the package cases at an origin
// of their own and every other case at a second one (the broker gives each origin a budget of file calls). The expected values are
// the answers Node 24 gives to the same code (the files sit in the app's folder here and in a folder of their own there, and every
// answer writes that folder as `/`), but for the ones marked Orivon's.
//
// Run with `npm run test:e2e`, or directly:
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/node-runtime/e2e-node-module.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { evaluateRetrying, HERMETIC_RESOLVER } from '../support/smoke-helpers.mjs'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { bundleForApp, serveApp } from './pinned-app.js'
import type { ModuleResults } from './module-loader-entry.js'
import type { Manifest } from '../../src/contracts/index.js'

let app: ElectronApplication | undefined
let results: ModuleResults
let detail = ''
/** A folder of the host, outside every app's files, holding a file that sets a flag when something evaluates it. */
let outsideFolder = ''

const shim = dirname(createRequire(import.meta.url).resolve('@orivon/shim/package.json'))
/** Whether the installed shim's bundler gives each module of a bundle its own file's name (`import.meta.url` for `createRequire`). */
const modulesKnowTheirNames = existsSync(join(shim, 'src/shim/bundler/program-identity.ts'))
/** Whether its `require` evaluates an ES module, as its support table says of `require.extensions`. */
const requiresEsModules = (JSON.parse(readFileSync(join(shim, 'src/shim/support.json'), 'utf8')) as { modules: Array<{ runtime: string, name: string, rows: Array<{ note: string, members: string[] }> }> })
  .modules.find((entry) => entry.runtime === 'node' && entry.name === 'module')?.rows.find((entry) => entry.members.includes('_extensions'))?.note.includes('evaluates it as an ES module') === true

/** The fixture app of `name` at an origin of its own, with the entry bundled as its page script, shown once its `moduleE2e` is set. */
async function openFixture (name: string, bundle: Uint8Array): Promise<Awaited<ReturnType<typeof navigateToFixture>>> {
  const origin = `https://${name}.orivon.test`
  const title = `${name} fixture`
  const manifest: Manifest = {
    orivonApiVersion: 0,
    id: `app.orivon.${name}`,
    name: `${name} fixture`,
    version: '1.0.0',
    entry: 'index.html',
    assets: ['page.js'],
    capabilities: { fs: { quotaBytes: 262_144 } }
  }
  // The page script is an ES module, so that `import.meta.url` is the page's own address.
  const html = `<!doctype html><html><head><title>${title}</title><script type="module" src="/page.js"></script></head><body><h1>${title}</h1></body></html>`
  const files = { '/index.html': new TextEncoder().encode(html), '/page.js': bundle }
  const served = await serveApp(app as ElectronApplication, origin, manifest, 'fs', files)
  expect(served, `the ${name} fixture is granted fs and registered for serving`).toEqual({ granted: true, registered: true })
  const view = await navigateToFixture(app as ElectronApplication, `${origin}/`, title)
  await waitForPageGlobal(view, 'moduleE2e')
  return view
}

beforeAll(async () => {
  outsideFolder = await mkdtemp(join(tmpdir(), 'orivon-module-outside-'))
  const outsideFile = join(outsideFolder, 'outside.cjs')
  await writeFile(outsideFile, "globalThis.moduleE2eOutsideEvaluated = true\nmodule.exports = 'read from outside'\n")
  app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
  const bundle = await bundleForApp(fileURLToPath(new URL('./module-loader-entry.ts', import.meta.url)), 'esm')
  interface Entry { moduleE2e?: Record<'run' | 'packages' | 'resolve', () => Promise<unknown>> }
  // The broker gives every origin a budget of file calls (a bucket of 200, refilled at 100 a second) and refuses a call past it with
  // "this origin is calling too frequently", which a page's main thread cannot wait out: each page writes only the files its cases use.
  const packagesView = await openFixture('node-module-packages-e2e', bundle)
  const packagesResults = await evaluateRetrying(packagesView, async () => await (globalThis as unknown as Entry).moduleE2e?.packages(), 120_000) as ModuleResults
  const resolveView = await openFixture('node-module-resolve-e2e', bundle)
  const resolveResults = await evaluateRetrying(resolveView, async () => await (globalThis as unknown as Entry).moduleE2e?.resolve(), 120_000) as ModuleResults
  const view = await openFixture('node-module-e2e', bundle)
  await view.evaluate((path: string) => { (globalThis as unknown as { moduleE2eOutsidePath: string }).moduleE2eOutsidePath = path }, outsideFile)
  const restResults = await evaluateRetrying(view, async () => await (globalThis as unknown as Entry).moduleE2e?.run(), 120_000) as ModuleResults
  const failed = [restResults, packagesResults, resolveResults].map((part) => part.error).find((error) => error !== undefined)
  results = { ...restResults, ...packagesResults, ...resolveResults, ...(failed === undefined ? {} : { error: failed }) }
  detail = JSON.stringify({ rest: restResults, packages: packagesResults, resolve: resolveResults })
}, 300_000)

// Closing takes longer than the default hook time on a loaded runner.
afterAll(async () => {
  if (app !== undefined) await closeElectronApp(app)
  expect(await assertNoElectronSurvivors()).toEqual([])
  if (outsideFolder !== '') await rm(outsideFolder, { recursive: true, force: true })
}, 60_000)

it('[app:node-module-require-packages-resolve-hooks-typescript-and-source-maps] createRequire of a file in the app\'s folder requires the app\'s CommonJS files (a file, the same exports again from the cache, a name without its extension, JSON, a folder\'s index and its package.json main, a file that throws left out of the cache) and a package folder by its exports (conditions in the order written, a pattern, a null target), its imports and its own name, with Node\'s ERR_PACKAGE_PATH_NOT_EXPORTED, ERR_PACKAGE_IMPORT_NOT_DEFINED and MODULE_NOT_FOUND with its requireStack; require.resolve takes paths; findPackageJSON finds the nearest package.json; Module._load fills require.cache and a function put over it is called by every later require; registerHooks runs a resolve hook and load hooks, the last registered first, until deregister; stripTypeScriptTypes strips and transforms byte for byte; SourceMap finds entries and origins; and a path outside the app\'s files is never read', () => {
  expect(results.error, detail).toBeUndefined()
  expect(results.loading, detail).toEqual({
    plain: {
      value: 42,
      filename: '/app/plain.js',
      dirname: '/app',
      id: '/app/plain.js',
      loadedWhileRunning: false,
      isMain: false,
      requireIsFunction: 'function'
    },
    sameObject: true,
    evaluations: 1,
    extensionless: true,
    json: { name: 'data', list: [1, 2, 3] },
    folderIndex: 'folder index',
    folderMain: 'main of with-main',
    resolved: '/app/plain.js',
    // A file that throws is dropped from the cache, so the second `require` runs it again.
    thrown: {
      first: { name: 'RangeError', message: 'thrown while loading' },
      second: { name: 'RangeError', message: 'thrown while loading' },
      evaluations: 2,
      stillCached: false
    },
    notFound: {
      name: 'Error',
      code: 'MODULE_NOT_FOUND',
      message: "Cannot find module './missing-file'\nRequire stack:\n- /page.js",
      requireStack: ['/page.js']
    },
    nestedNotFound: {
      name: 'Error',
      code: 'MODULE_NOT_FOUND',
      message: "Cannot find module './does-not-exist'\nRequire stack:\n- /app/needs-missing.js\n- /page.js",
      requireStack: ['/app/needs-missing.js', '/page.js']
    }
  })
  expect(results.packages, detail).toEqual({
    // `require` takes the `require` condition of `.`, not `import`; `#dep` and `#util/*` are the package's `imports`, and `fancy/feature` from inside it is its own name.
    main: { name: 'fancy main', dep: 'dep for node', shout: 'HI!', viaOwnName: 'feature for node', tool: 'tool hammer' },
    mainChildren: [
      '/node_modules/fancy/lib/dep-node.js',
      '/node_modules/fancy/lib/util/shout.js',
      '/node_modules/fancy/lib/feature-node.js',
      '/node_modules/fancy/lib/tools/hammer.js'
    ],
    feature: 'feature for node',
    // The first condition written that matches wins: `require` stands before `node` in `./ordered`.
    ordered: 'the require condition came first',
    tool: 'tool hammer',
    version: '2.0.0',
    resolved: {
      main: '/node_modules/fancy/lib/main.js',
      feature: '/node_modules/fancy/lib/feature-node.js',
      tool: '/node_modules/fancy/lib/tools/hammer.js',
      json: '/node_modules/fancy/package.json'
    },
    notExported: {
      name: 'Error',
      code: 'ERR_PACKAGE_PATH_NOT_EXPORTED',
      message: 'Package subpath \'./hidden\' is not defined by "exports" in /node_modules/fancy/package.json'
    },
    nullTarget: {
      name: 'Error',
      code: 'ERR_PACKAGE_PATH_NOT_EXPORTED',
      message: 'Package subpath \'./tools/private/secret\' is not defined by "exports" in /node_modules/fancy/package.json'
    },
    badImport: {
      name: 'TypeError',
      code: 'ERR_PACKAGE_IMPORT_NOT_DEFINED',
      message: 'Package import specifier "#nope" is not defined in package /node_modules/fancy/package.json imported from /node_modules/fancy/lib/bad-import.js'
    },
    notInstalled: {
      name: 'Error',
      code: 'MODULE_NOT_FOUND',
      message: "Cannot find module 'not-installed-anywhere'\nRequire stack:\n- /page.js",
      requireStack: ['/page.js']
    }
  })
  expect(results.resolving, detail).toEqual({
    bare: '/vendor/node_modules/helper/index.js',
    relative: '/app/plain.js',
    firstPathLacksIt: '/vendor/node_modules/helper/index.js',
    withoutPaths: {
      name: 'Error',
      code: 'MODULE_NOT_FOUND',
      message: "Cannot find module 'helper'\nRequire stack:\n- /page.js",
      requireStack: ['/page.js']
    },
    wrongPaths: {
      name: 'Error',
      code: 'MODULE_NOT_FOUND',
      message: "Cannot find module 'helper'\nRequire stack:\n- /page.js",
      requireStack: ['/page.js']
    },
    builtin: 'node:path',
    builtinPaths: null,
    request: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "request" argument must be of type string. Received type number (5)' }
  })
  expect(results.packageJson, detail).toEqual({
    bare: '/node_modules/fancy/package.json',
    relative: '/package.json',
    byUrl: '/node_modules/fancy/package.json',
    nested: '/app/with-main/package.json',
    unresolvable: { name: 'Error', code: 'ERR_MODULE_NOT_FOUND', message: "Cannot find package 'nothing-is-installed' imported from /page.js" },
    // The class alone: Node words and codes it from its own URL parser.
    badSpecifier: 'TypeError'
  })
  expect(results.loadAndCache, detail).toEqual({
    loaded: { n: 1 },
    cached: {
      id: '/app/loaded.js',
      filename: '/app/loaded.js',
      path: '/app',
      loaded: true,
      sameExports: true,
      paths: ['/app/node_modules', '/node_modules'],
      isModule: true,
      sameCache: true
    },
    evaluationsAfterLoad: 1,
    againIsCached: true,
    // Deleting the cache entry makes the next `require` read the file again, and a function put over `_load` is called by it.
    evaluationsAfterEviction: 2,
    reloadedIsNew: true,
    replaced: {
      requests: ['./app/data.json', './app/loaded.js'],
      result: [{ name: 'data', list: [1, 2, 3] }, true]
    },
    restored: true
  })
  // The hooks that registered last run first, and each holds the one before it as `nextLoad`; a request `require` answered once is answered from what it kept, so the second name is one never asked.
  expect(results.hooks, detail).toEqual({
    resolved: 'answer from a file',
    loaded: ['hello the inner hook', 'outer the inner hook'],
    log: [
      { resolve: 'virtual:answer', parent: 'file:///page.js', conditions: ['require', 'node', 'node-addons', 'module-sync'] },
      { load: 'file:///app/answer.js', hasSource: true },
      { resolve: './app/templated.js', parent: 'file:///page.js', conditions: ['require', 'node', 'node-addons', 'module-sync'] },
      { load: 'file:///app/templated.js', hasSource: true },
      { resolve: './app/templated-again.js', parent: 'file:///page.js', conditions: ['require', 'node', 'node-addons', 'module-sync'] },
      { load: 'file:///app/templated-again.js', hasSource: true }
    ],
    order: ['outer', 'inner', 'outer', 'inner', 'outer', 'inner', 'deregistered'],
    afterDeregister: {
      templated: 'hello __WHO__',
      virtual: {
        name: 'Error',
        code: 'MODULE_NOT_FOUND',
        message: "Cannot find module 'virtual:later'\nRequire stack:\n- /page.js",
        requireStack: ['/page.js']
      }
    },
    refused: {
      resolveNotFunction: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "hooks.resolve" property must be of type function. Received type number (5)' },
      loadNotFunction: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "hooks.load" property must be of type function. Received type string (\'x\')' }
    }
  })
  // The output is Node's engine's, byte for byte: types blanked out in strip mode (the line breaks stay), enums and namespaces and parameter properties compiled in transform mode.
  const transformed = 'var Direction = /*#__PURE__*/ function(Direction) {\n' +
    '    Direction[Direction["Up"] = 0] = "Up";\n' +
    '    Direction[Direction["Down"] = 1] = "Down";\n' +
    '    return Direction;\n' +
    '}(Direction || {});\n' +
    '(function(Shapes) {\n' +
    '    Shapes.sides = 4;\n' +
    '})(Shapes || (Shapes = {}));\n' +
    'class Box {\n' +
    '    size;\n' +
    '    constructor(size){\n' +
    '        this.size = size;\n' +
    '    }\n' +
    '}\n' +
    'export { Direction, Shapes, Box };\n' +
    'var Shapes;\n'
  const stripped = '                                        \n' +
    'const origin        = { x: 0, y: 0 }\n' +
    'function add                   (a   , b   )         { return a + b }\n' +
    '                                \n' +
    'export { add, origin }\n'
  expect(results.typescript, detail).toEqual({
    strip: stripped,
    transform: transformed,
    withMap: `${transformed}\n\n//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJzb3VyY2VzIjpbIiJdLCJuYW1lcyI6W10sIm1hcHBpbmdzIjoiQUFBQSxJQUFBLEFBQUssbUNBQUE7OztXQUFBO0VBQUE7VUFDSztXQUFzQixRQUFRO0FBQUUsR0FBaEMsV0FBQTtBQUNWLE1BQU07O0lBQU0sWUFBYSxBQUFpQixJQUFZLENBQUU7YUFBZCxPQUFBO0lBQWU7QUFBRTtBQUMzRCxTQUFTLFNBQVMsRUFBRSxNQUFNLEVBQUUsR0FBRyxHQUFFIn0=`,
    withUrl: `${stripped}\n\n//# sourceURL=point.ts`,
    enumInStripMode: { name: 'SyntaxError', code: 'ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX', message: 'TypeScript enum is not supported in strip-only mode' },
    invalid: {
      name: 'SyntaxError',
      code: 'ERR_INVALID_TYPESCRIPT_SYNTAX',
      message: 'Unexpected token `=`. Expected an identifier, void, yield, null, await, break, a string literal, a numeric literal, true, false, `, -, import, this, typeof, {, [, ('
    },
    badCode: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "code" argument must be of type string. Received type number (5)' },
    badMode: { name: 'TypeError', code: 'ERR_INVALID_ARG_VALUE', message: "The property 'options.mode' must be one of: 'strip', 'transform'. Received 'both'" },
    warnings: ['ExperimentalWarning: stripTypeScriptTypes is an experimental feature and might change at any time']
  })
  expect(results.sourceMap, detail).toEqual({
    payload: {
      version: 3,
      file: 'out.js',
      sourceRoot: '',
      sources: ['src/a.ts', 'src/b.ts'],
      sourcesContent: ['const alpha = 1\n', 'const beta = 2\n'],
      names: ['alpha', 'beta'],
      mappings: 'AAAA,MAAMA,QAAQ;ACAd,MAAMC,OAAO'
    },
    // A column between two segments finds the one before it, a column past the last finds the last, and a line past the end finds the last of the map; lines and columns are 0-based here.
    entries: [
      { generatedLine: 0, generatedColumn: 0, originalSource: 'src/a.ts', originalLine: 0, originalColumn: 0 },
      { generatedLine: 0, generatedColumn: 0, originalSource: 'src/a.ts', originalLine: 0, originalColumn: 0 },
      { generatedLine: 0, generatedColumn: 6, originalSource: 'src/a.ts', originalLine: 0, originalColumn: 6, name: 'alpha' },
      { generatedLine: 0, generatedColumn: 14, originalSource: 'src/a.ts', originalLine: 0, originalColumn: 14 },
      { generatedLine: 1, generatedColumn: 0, originalSource: 'src/b.ts', originalLine: 0, originalColumn: 0 },
      { generatedLine: 1, generatedColumn: 6, originalSource: 'src/b.ts', originalLine: 0, originalColumn: 6, name: 'beta' },
      { generatedLine: 1, generatedColumn: 13, originalSource: 'src/b.ts', originalLine: 0, originalColumn: 13, name: 'beta' }
    ],
    // `findOrigin` takes 1-based lines and columns.
    origins: [
      { fileName: 'src/a.ts', lineNumber: 1, columnNumber: 1 },
      { fileName: 'src/a.ts', lineNumber: 1, columnNumber: 4 },
      { name: 'alpha', fileName: 'src/a.ts', lineNumber: 1, columnNumber: 7 },
      { fileName: 'src/b.ts', lineNumber: 1, columnNumber: 1 },
      { name: 'beta', fileName: 'src/b.ts', lineNumber: 1, columnNumber: 7 },
      { name: 'beta', fileName: 'src/b.ts', lineNumber: 2, columnNumber: 1 }
    ],
    badPayload: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "payload" argument must be of type object. Received type number (5)' }
  })
  // Orivon's: nothing outside the app's files is read, and the host path is a request nothing answers. Node reads the file, evaluates it and returns what it exports (`require`, `_load`) or its path (`resolve`), and refuses only the `file:` URL.
  expect(results.outside, detail).toEqual({
    require: {
      thrown: {
        name: 'Error',
        code: 'MODULE_NOT_FOUND',
        message: "Cannot find module '<outside>/outside.cjs'\nRequire stack:\n- /page.js",
        requireStack: ['/page.js']
      }
    },
    resolve: {
      thrown: {
        name: 'Error',
        code: 'MODULE_NOT_FOUND',
        message: "Cannot find module '<outside>/outside.cjs'\nRequire stack:\n- /page.js",
        requireStack: ['/page.js']
      }
    },
    viaLoad: { thrown: { name: 'Error', code: 'MODULE_NOT_FOUND', message: "Cannot find module '<outside>/outside.cjs'", requireStack: [] } },
    viaUrl: {
      thrown: {
        name: 'Error',
        code: 'MODULE_NOT_FOUND',
        message: "Cannot find module 'file://<outside>/outside.cjs'\nRequire stack:\n- /page.js",
        requireStack: ['/page.js']
      }
    },
    evaluated: false
  })
  expect(results.refusals, detail).toEqual({
    // `import.meta.url` names the module's own file, as in Node, where the shim's bundler step gives each module its name, and
    // the page's own address otherwise. Either is a folder outside the app's own, so a relative `require` from it finds no file
    // of the app (Node, with that file next to the app's, loads it: `{ returned: 42 }`).
    viaImportMetaUrl: {
      thrown: {
        name: 'Error',
        code: 'MODULE_NOT_FOUND',
        message: `Cannot find module './app/plain.js'\nRequire stack:\n- ${modulesKnowTheirNames ? '/test/node-runtime/module-loader-entry.ts' : '/page.js'}`,
        requireStack: [modulesKnowTheirNames ? '/test/node-runtime/module-loader-entry.ts' : '/page.js']
      }
    },
    // Node 24 returns an ES module's namespace; a shim that cannot evaluate one in a `require` names the call that can.
    esModule: requiresEsModules
      ? { returned: ['answer'] }
      : {
          thrown: {
            name: 'OrivonShimError',
            message: "orivon-node-shim: require('/app/esm.mjs') is an ES module, which a CommonJS require cannot evaluate here: import it"
          }
        },
    badArgument: {
      name: 'TypeError',
      code: 'ERR_INVALID_ARG_VALUE',
      message: "The argument 'filename' must be a file URL object, file URL string, or absolute path string. Received 5"
    },
    relativeArgument: {
      name: 'TypeError',
      code: 'ERR_INVALID_ARG_VALUE',
      message: "The argument 'filename' must be a file URL object, file URL string, or absolute path string. Received 'app/plain.js'"
    },
    // Orivon's: `createRequire` takes an `https:` address by its path, which is what a bundle's `import.meta.url` is (Node refuses it with `ERR_INVALID_ARG_VALUE`).
    fromAddress: { returned: 42 }
  })
})
