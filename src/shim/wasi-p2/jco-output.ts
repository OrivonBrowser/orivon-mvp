// What the text of jco's output says about itself, and the command that makes output the host can run. Plain text and constants with no
// import of the host, so the browser's main process can read a component's glue without reaching the code that runs one.

/**
 * Every import this host answers with a promise, in jco's selector form. A
 * port transpiles with exactly these as `--async-imports`; one left out would
 * receive a promise where it expects a value. A function with no result,
 * such as wasi:cli/exit's, must stay synchronous: jco's glue treats a throw
 * from an asynchronous one as a trap it never reports.
 */
export const ASYNC_IMPORTS: readonly string[] = [
  'wasi:io/poll#poll',
  'wasi:io/poll#[method]pollable.block',
  ...['blocking-read', 'blocking-skip'].map((name) => `wasi:io/streams#[method]input-stream.${name}`),
  ...['blocking-write-and-flush', 'blocking-flush', 'blocking-write-zeroes-and-flush', 'blocking-splice'].map((name) => `wasi:io/streams#[method]output-stream.${name}`),
  'wasi:sockets/tcp#[method]tcp-socket.finish-listen',
  'wasi:sockets/udp#[method]udp-socket.finish-bind',
  ...[
    'sync-data', 'sync', 'set-size', 'read', 'write', 'read-directory', 'create-directory-at', 'stat', 'stat-at',
    'readlink-at', 'open-at', 'remove-directory-at', 'rename-at', 'unlink-file-at', 'metadata-hash', 'metadata-hash-at'
  ].map((name) => `wasi:filesystem/types#[method]descriptor.${name}`)
]

/** The one export a command component is entered through; it must be asynchronous so the imports above can suspend. */
export const ASYNC_EXPORTS: readonly string[] = ['wasi:cli/run#run']

/**
 * jco's glue names each import it lowers `<interface>@<version>#<camelCaseName>`
 * and marks an asynchronous one right after; the pattern survives a minifier.
 */
const TRAMPOLINE = /([\w$]+)\.fnName\s*=\s*(['"])([^'"@]+)@[^'"#]*#([^'"]+)\2\s*[;,]?\s*(\1\.manuallyAsync\s*=\s*(?:true|!0))?/g

function camelCase (name: string): string {
  return name.replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase())
}

/** `wasi:io/poll#[method]pollable.block` as the glue names it: `wasi:io/poll#block`. */
function glueName (selector: string): string {
  const [iface = '', fn = ''] = selector.split('#')
  return `${iface}#${camelCase(fn.slice(fn.lastIndexOf('.') + 1))}`
}

const ASYNC_GLUE_NAMES = new Set(ASYNC_IMPORTS.map(glueName))

/** What a logic component imports of the browser and exports for it to call (resources/wit/orivon-integration.wit). */
export const REACTOR_IMPORT = 'orivon:integration/uses'
/** The import with which a component says what a call is doing; it answers at once and suspends nowhere, so it is not one of the asynchronous imports. */
export const PROGRESS_IMPORT = 'orivon:integration/progress'
export const REACTOR_EXPORT = 'orivon:integration/provider'
const REACTOR_ASYNC_IMPORTS: readonly string[] = [`${REACTOR_IMPORT}#call`]
const REACTOR_ASYNC_EXPORTS: readonly string[] = [`${REACTOR_EXPORT}#call`]
export const BACKGROUND_EXPORT = 'orivon:integration/background'
const REACTOR_GLUE_NAMES = new Set([...ASYNC_GLUE_NAMES, ...REACTOR_ASYNC_IMPORTS.map(glueName)])

/** What a Swarm node imports of the browser beyond WASI 0.2 (resources/wit/orivon-node.wit): one function, answered later. */
export const NODE_CHAIN_IMPORT = 'orivon:node/chain'
const NODE_ASYNC_IMPORTS: readonly string[] = [`${NODE_CHAIN_IMPORT}#request`]
const NODE_GLUE_NAMES = new Set([...ASYNC_GLUE_NAMES, ...NODE_ASYNC_IMPORTS.map(glueName)])

/** A library a component's glue links: the interface it imports and the id a site declares the library under. */
export interface LibraryImport {
  /** `orivon:lib/hash`, the name the glue reads the import by. */
  readonly interface: string
  /** `lib.hash@0.1.0`. */
  readonly declared: string
}

const LIBRARY_IMPORT = /orivon:lib\/([a-z][a-z0-9-]{0,39})@((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?)/g

/** Every library `glue` links, once each. A name with no version could not be declared, so it names none. */
export function libraryImportsOf (glue: string): LibraryImport[] {
  const found = new Map<string, LibraryImport>()
  for (const [, name, version] of glue.matchAll(LIBRARY_IMPORT)) {
    const declared = `lib.${name as string}@${version as string}`
    if (!found.has(declared)) found.set(declared, { interface: `orivon:lib/${name as string}`, declared })
  }
  return [...found.values()]
}

/** Whether `text` is jco's instantiation-mode output at all: a fallback page served for a missing file is not. */
export function isJcoOutput (text: string): boolean {
  return /export\s*(?:async\s+)?function\s+instantiate\b|export\s*\{[^}]*\binstantiate\b/.test(text) && new RegExp(TRAMPOLINE.source).test(text)
}

/** The imports of `names` that `glue` lowers synchronously. */
function unmarkedIn (glue: string, names: ReadonlySet<string>): string[] {
  const unmarked: string[] = []
  for (const [, , , iface, fn, marked] of glue.matchAll(TRAMPOLINE)) {
    const name = `${iface}#${fn}`
    if (names.has(name) && marked === undefined) unmarked.push(name)
  }
  return unmarked
}

/**
 * The imports the host answers asynchronously that `glue` lowers synchronously: each would receive a promise. A reactor's glue
 * is also checked for the one import its world has beyond the command's.
 */
export function unmarkedAsyncImports (glue: string, reactor = false): string[] {
  return unmarkedIn(glue, reactor ? REACTOR_GLUE_NAMES : ASYNC_GLUE_NAMES)
}

/** `unmarkedAsyncImports` for a local node's glue, which is also checked for the import its world has beyond the command's. */
export function unmarkedNodeAsyncImports (glue: string): string[] {
  return unmarkedIn(glue, NODE_GLUE_NAMES)
}

/** The command a port transpiles a component with, for the message that refuses output made otherwise. */
export function transpileCommand (component: string): string {
  const name = component.replace(/^.*\//, '').replace(/\.wasm$/, '')
  return `jco transpile ${component} --name ${name} -o ${name}.p2 --instantiation async --async-mode jspi --no-nodejs-compat ` +
    `--async-exports wasi:cli/run#run ${ASYNC_IMPORTS.map((selector) => `--async-imports '${selector}'`).join(' ')}`
}

/**
 * The command `transpileCommand` names, for a logic component: its one import and its one export are asynchronous as well.
 * `background` adds `background.run` for a component that exports it; naming an export a component lacks is not needed otherwise.
 */
export function reactorTranspileCommand (component: string, background = false): string {
  const name = component.replace(/^.*\//, '').replace(/\.wasm$/, '')
  return `jco transpile ${component} --name ${name} -o ${name}.p2 --instantiation async --async-mode jspi --no-nodejs-compat ` +
    [...[...REACTOR_ASYNC_EXPORTS, ...(background ? [`${BACKGROUND_EXPORT}#run`] : [])].map((selector) => `--async-exports '${selector}'`), ...[...ASYNC_IMPORTS, ...REACTOR_ASYNC_IMPORTS].map((selector) => `--async-imports '${selector}'`)].join(' ')
}

/** The command `transpileCommand` names, for a local node: its one import beyond the command's is asynchronous as well. */
export function nodeTranspileCommand (component: string): string {
  return `${transpileCommand(component)} ${NODE_ASYNC_IMPORTS.map((selector) => `--async-imports '${selector}'`).join(' ')}`
}
