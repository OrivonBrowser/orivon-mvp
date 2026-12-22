// V8's compiled form of the main bundle (`out/main/index.js`), made when a package is built and shipped beside it, so
// the first start of a build, and every start of a program whose path changes, has no whole compile to do.
//
// V8 checks no more than the LENGTH of the source the data was made from, and the data carries no checksum: data of
// another build would run the other code, and damaged data can end the process where no `catch` sees it. So V8 is
// given neither file before both match the SHA-256 written when they were made.
//
// `start.ts` loads this before the bundle, and the build runs it as plain Node: built-in modules only.
import { createHash } from 'node:crypto'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import vm from 'node:vm'

/** Where the data and the two hashes sit, beside the source. `scripts/build/shipped-code.mjs` removes the same two files. */
export function shippedCodePaths (filename: string): { readonly data: string, readonly hashes: string } {
  return { data: `${filename}.v8-data`, hashes: `${filename}.v8-data.json` }
}

interface Hashes { readonly source: string, readonly data: string }

type Wrapper = (exports: unknown, require: NodeJS.Require, module: NodeJS.Module, filename: string, dirname: string) => void

const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')

// The maker and the loader compile through here, so the source V8 sees and the options it is given are the same.
// The first line is the wrapper's alone and `lineOffset` takes it back: a stack trace names the file's own lines and columns.
function compile (source: string, filename: string, cachedData?: Buffer): vm.Script {
  const emitWarning = process.emitWarning
  // Node calls the default loader of `import()` experimental, once, when a script first asks for it: not a line for every start.
  process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
    if (!String(warning).includes('USE_MAIN_CONTEXT_DEFAULT_LOADER')) Reflect.apply(emitWarning, process, [warning, ...rest])
  }) as typeof process.emitWarning
  try {
    return new vm.Script(`(function (exports, require, module, __filename, __dirname) {\n${source}\n})`, {
      filename,
      lineOffset: -1,
      importModuleDynamically: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER,
      ...(cachedData === undefined ? {} : { cachedData })
    })
  } finally {
    process.emitWarning = emitWarning
  }
}

/**
 * Writes the two files for `filename` and returns the size of the data. Only the Electron binary that will load the
 * bundle can make data V8 accepts. Throws when V8 does not take its own data back.
 */
export function makeShippedCode (filename: string): number {
  const bytes = readFileSync(filename)
  const source = bytes.toString('utf8')
  // Taken before the script runs: the outer code alone, which loads as fast as data made after a run.
  const data = compile(source, filename).createCachedData()
  if (compile(source, filename, data).cachedDataRejected === true) throw new Error(`V8 refused the data it had just made for ${filename}`)
  const paths = shippedCodePaths(filename)
  writeFileSync(paths.data, data)
  writeFileSync(paths.hashes, JSON.stringify({ source: sha256(bytes), data: sha256(data) } satisfies Hashes))
  return data.length
}

export function removeShippedCode (filename: string): void {
  for (const path of Object.values(shippedCodePaths(filename))) rmSync(path, { force: true })
}

/** The script compiled with the shipped data, or undefined when this build has none. Throws with the reason when it has and it cannot be used. */
function prepare (filename: string): vm.Script | undefined {
  const paths = shippedCodePaths(filename)
  let written: Hashes
  let data: Buffer
  try {
    written = JSON.parse(readFileSync(paths.hashes, 'utf8')) as Hashes
    data = readFileSync(paths.data)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
  const source = readFileSync(filename)
  if (sha256(source) !== written.source) throw new Error('it was made from another source')
  if (sha256(data) !== written.data) throw new Error('its data is damaged')
  const script = compile(source.toString('utf8'), filename, data)
  if (script.cachedDataRejected === true) throw new Error('V8 refused its data')
  return script
}

/**
 * Loads `filename` with its shipped compiled code, as `require` would: the same `require`, `module` and names, in
 * Node's module cache before it runs, so a file that requires it back meets the same module. Undefined means nothing
 * of it ran and the caller is to `require` it: silently when the build ships no data (every build but a package),
 * with one line when it does and it cannot be used. What the bundle itself throws passes, and it never runs twice.
 */
export function loadShippedCode (filename: string, warn: (line: string) => void = console.warn): { readonly exports: unknown } | undefined {
  let wrapper: Wrapper
  let module: NodeJS.Module
  let bundleRequire: NodeJS.Require
  try {
    const script = prepare(filename)
    if (script === undefined) return undefined
    bundleRequire = createRequire(filename)
    const Module = bundleRequire('node:module') as { new (id: string): NodeJS.Module, _nodeModulePaths: (from: string) => string[] }
    module = new Module(filename)
    module.filename = filename
    module.paths = Module._nodeModulePaths(dirname(filename))
    wrapper = script.runInThisContext() as Wrapper
  } catch (error) {
    warn(`[orivon] shipped compiled code not used: ${error instanceof Error ? error.message : String(error)}`)
    return undefined
  }
  bundleRequire.cache[filename] = module
  try {
    Reflect.apply(wrapper, module.exports, [module.exports, bundleRequire, module, filename, dirname(filename)])
  } catch (error) {
    // As `require` does with a module that threw: it is not left half made in the cache.
    delete bundleRequire.cache[filename]
    throw error
  }
  module.loaded = true
  return { exports: module.exports }
}
