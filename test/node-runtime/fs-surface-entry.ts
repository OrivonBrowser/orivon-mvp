// Bundled against the shim by ./e2e-node-fs-path-os.test.ts into the fixture app's page script: the parts of `fs` a Node
// program reaches for beyond reading and writing a file. The `Stats` and `Dirent` classes (and the bigint form of `stat`),
// `utimes`, `glob` in its three forms, `readv`, `cp` and `cpSync` of a folder tree, `truncate`, `exists`, `link`,
// `openAsBlob` and `fs.constants`, and the names `fs` exports. Node 24 gives the same answers to every case, except the
// one marked as Orivon's: `link`, which Node would make. A run works in a folder of its own, so one repeated after a reload
// does not meet the files of the one before.
//
// The cases are split into three parts, each run at an origin of its own: together they make more calls than one origin's
// budget of control calls allows in a burst (the spec says why), so no part makes more than about 120. A part builds the
// tree it reads, and a case that depends on the tree's state sets that state itself.

import * as fs from 'fs'
import * as path from 'path'

/** What a step answered, or why it threw: `String(error)` carries the error's name and message. */
type Outcome<T> = T | { error: string }

interface Shape { readonly name: string, readonly isDirent?: boolean, readonly file: boolean, readonly directory: boolean, readonly parentPath?: string }

/** What a call that should have thrown threw, in the fields an app branches on; `threw: false` when it returned. */
export type Raised = { threw: false } | { threw: true, name: string, code: string | undefined, message: string }

export interface SharedFile {
  readonly nlink: number[]
  readonly sameIno: boolean
  readonly throughFirst: string
  readonly left: string
  readonly linkCountLeft: number
  readonly synchronous: string
}

export interface FsSurfaceResults {
  /** The folder of the app's files this run worked in. */
  readonly root?: string
  /** The names `fs` has, sorted, and which of them are not functions. */
  readonly names?: Outcome<{ names: string[], notFunctions: string[] }>
  /** `stat` and `readdir` with file types: the classes of what they answer, and the bigint form of `stat`. */
  readonly classes?: Outcome<{
    classTypes: string[]
    stats: { isStats: boolean, className: string, size: number, file: boolean, directory: boolean, link: boolean, mtimeIsDate: boolean }
    bigint: { isStats: boolean, className: string, sizeType: string, size: string, mtimeMsType: string, mtimeNsType: string, msIsNanosecondsOverAMillion: boolean, file: boolean }
    dirents: Shape[]
  }>
  /** `utimes` with a number of seconds and a `Date`, what `stat` answers after it, and a path that is not there. */
  readonly utimes?: Outcome<{ atimeMs: number, mtimeMs: number, mtime: string, missing: string }>
  /** `glob` with a pattern, a list of patterns, `exclude` and `withFileTypes`, in the callback, synchronous and promise forms. */
  readonly glob?: Outcome<{
    pattern: string[]
    patterns: string[]
    excluded: string[]
    entries: Shape[]
    callback: string[]
    promise: string[]
  }>
  /** `readv` at the cursor, again at the cursor, at a position, and past the end. */
  readonly readv?: Outcome<{
    atCursor: ReadvResult
    continued: ReadvResult
    positional: ReadvResult
    afterPositional: ReadvResult
  }>
  /** `cp` with `filter` and `preserveTimestamps` (`filtered`) and `cpSync` (`synchronous`): what each made, and what `filter` was asked about. Each half is answered by its own part. */
  readonly cp?: Outcome<{
    filtered?: { tree: string[], asked: string[], preservedMtimeMs: number }
    synchronous?: { tree: string[], text: string, freshTime: boolean }
  }>
  /** `truncate` shorter, longer and with no length, and a file that is not there. */
  readonly truncate?: Outcome<{ shorter: string, longer: number[], none: number, missing: string }>
  /** What `exists` calls back with for a file and for a path that is not there, and how many arguments it passes. */
  readonly exists?: Outcome<{ file: boolean, missing: boolean, argumentCount: number }>
  /** `link` checks its arguments and the files; then it makes the second name (`shared`), or with a shim that has no hard links fails `EPERM`. */
  readonly link?: Outcome<{ code: string, syscall: string, names: boolean, madeNothing: boolean, missingSource: string, taken: string, badExistingPath: Raised, badNewPath: Raised, shared: SharedFile | null }>
  /** `openAsBlob` of a file, with and without a `type`, and of a path that is not there. */
  readonly blob?: Outcome<{ isBlob: boolean, size: number, text: string, type: string, typed: string, missing: string }>
  /** The keys of `fs.constants`, sorted, and the value of every key. */
  readonly constants?: Outcome<{ keys: string[], values: Record<string, number> }>
  readonly error?: string
}

interface ReadvResult { readonly bytesRead: number, readonly texts: string[], readonly sameBuffers: boolean }

/** The folder of this run, and a path in it. */
let root = ''
const at = (name: string): string => `${root}/${name}`

type Done<T> = (error: NodeJS.ErrnoException | null, value?: T) => void
const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)
const codeOf = (error: unknown): string => (error as { code?: string }).code ?? String(error)
const byName = (a: { name: string }, b: { name: string }): number => (a.name < b.name ? -1 : 1)

async function attempt<T> (step: () => T | Promise<T>): Promise<Outcome<T>> {
  try { return await step() } catch (error) { return { error: String(error) } }
}

/** What `step` throws synchronously, as `threw: true` with its class, `code` and message; `threw: false` when it returns. */
function raises (step: () => unknown): Raised {
  try {
    step()
    return { threw: false }
  } catch (error) {
    const { name, code, message } = error as { name: string, code?: string, message: string }
    return { threw: true, name, code, message }
  }
}

/** The code `step` fails with, or `'no error'`. */
async function failure (step: () => unknown): Promise<string> {
  try { await step(); return 'no error' } catch (error) { return codeOf(error) }
}

/** A callback-style call as a promise: `start` is given the callback to pass. */
async function call<T = void> (start: (done: Done<T>) => void): Promise<T> {
  return await new Promise<T>((resolve, reject) => { start((error, value) => { if (error === null) resolve(value as T); else reject(error) }) })
}

async function put (name: string, content: string): Promise<void> {
  await fs.promises.mkdir(path.dirname(at(name)), { recursive: true })
  await fs.promises.writeFile(at(name), content)
}

/** The tree most cases read: two files, a folder with a file, a folder inside it with one, a second file there, and an empty folder. */
async function makeTree (): Promise<void> {
  await put('tree/a.txt', 'alpha')
  await put('tree/b.md', 'beta')
  await put('tree/sub/c.txt', 'gamma')
  await put('tree/sub/deeper/d.txt', 'delta')
  await put('tree/sub/e.md', 'epsilon')
  await fs.promises.mkdir(at('tree/empty'), { recursive: true })
}

const shapeOf = (entry: fs.Dirent): Shape => ({ name: entry.name, file: entry.isFile(), directory: entry.isDirectory() })

/** Every path under `folder`, relative to it, folders with a trailing slash, sorted. */
async function walk (folder: string, prefix = ''): Promise<string[]> {
  const found: string[] = []
  for (const entry of await fs.promises.readdir(folder, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      found.push(`${prefix}${entry.name}/`)
      found.push(...await walk(`${folder}/${entry.name}`, `${prefix}${entry.name}/`))
    } else found.push(`${prefix}${entry.name}`)
  }
  return found.sort()
}

async function namesCase (): Promise<NonNullable<FsSurfaceResults['names']>> {
  const module = fs as unknown as Record<string, unknown>
  const names = Object.keys(module).filter((name) => name !== 'default').sort()
  return { names, notFunctions: names.filter((name) => typeof module[name] !== 'function') }
}

async function classesCase (): Promise<NonNullable<FsSurfaceResults['classes']>> {
  const file = at('tree/a.txt')
  const stats = await call<fs.Stats>((done) => { fs.stat(file, done) })
  const big = await call<fs.BigIntStats>((done) => { fs.stat(file, { bigint: true }, done) })
  const dirents = await call<fs.Dirent[]>((done) => { fs.readdir(at('tree'), { withFileTypes: true }, done) })
  return {
    classTypes: [typeof fs.Stats, typeof fs.Dirent],
    stats: {
      isStats: stats instanceof fs.Stats,
      className: stats.constructor.name,
      size: stats.size,
      file: stats.isFile(),
      directory: stats.isDirectory(),
      link: stats.isSymbolicLink(),
      mtimeIsDate: stats.mtime instanceof Date
    },
    bigint: {
      isStats: (big as unknown) instanceof fs.Stats,
      className: big.constructor.name,
      sizeType: typeof big.size,
      size: String(big.size),
      mtimeMsType: typeof big.mtimeMs,
      mtimeNsType: typeof big.mtimeNs,
      msIsNanosecondsOverAMillion: big.mtimeNs / 1_000_000n === big.mtimeMs,
      file: big.isFile()
    },
    dirents: dirents.map((entry) => ({ ...shapeOf(entry), isDirent: entry instanceof fs.Dirent, parentPath: entry.parentPath })).sort(byName)
  }
}

async function utimesCase (): Promise<NonNullable<FsSurfaceResults['utimes']>> {
  const file = at('tree/a.txt')
  // Seconds for the access time, a Date for the modification time.
  await call((done) => { fs.utimes(file, 1_500_000_000, new Date(1_600_000_000_000), done) })
  const stats = await call<fs.Stats>((done) => { fs.stat(file, done) })
  return {
    atimeMs: stats.atimeMs,
    mtimeMs: stats.mtimeMs,
    mtime: stats.mtime.toISOString(),
    missing: await failure(async () => { await call((done) => { fs.utimes(at('tree/not-there.txt'), 1, 1, done) }) })
  }
}

async function globCase (): Promise<NonNullable<FsSurfaceResults['glob']>> {
  const cwd = at('tree')
  const pathsOf = (matches: readonly string[]): string[] => [...matches].sort()
  const collected: string[] = []
  for await (const match of fs.promises.glob('**/*.txt', { cwd })) collected.push(match)
  return {
    pattern: pathsOf(fs.globSync('**/*.txt', { cwd })),
    patterns: pathsOf(fs.globSync(['*.md', 'sub/*.md'], { cwd })),
    // The function is told each entry's path, and a folder it leaves out is not walked.
    excluded: pathsOf(fs.globSync('**/*.txt', { cwd, exclude: (name) => String(name).startsWith('sub') })),
    entries: fs.globSync('sub/*', { cwd, withFileTypes: true }).map(shapeOf).sort(byName),
    callback: pathsOf(await call<string[]>((done) => { fs.glob('**/*.txt', { cwd }, done) })),
    promise: pathsOf(collected)
  }
}

async function readvCase (): Promise<NonNullable<FsSurfaceResults['readv']>> {
  await put('data/ten.txt', 'abcdefghij')
  const fd = await call<number>((done) => { fs.open(at('data/ten.txt'), 'r', done) })
  const read = async (lengths: number[], position?: number): Promise<ReadvResult> => {
    const buffers = lengths.map((length) => new Uint8Array(length))
    return await new Promise((resolve, reject) => {
      const done = (error: Error | null, bytesRead: number, returned: readonly NodeJS.ArrayBufferView[]): void => {
        if (error !== null) reject(error)
        else resolve({ bytesRead, texts: buffers.map((view) => decode(view).replaceAll('\0', '.')), sameBuffers: returned === buffers })
      }
      if (position === undefined) fs.readv(fd, buffers, done); else fs.readv(fd, buffers, position, done)
    })
  }
  try {
    const atCursor = await read([3, 4])
    // The cursor moved to 7: 'hij' is what is left, and the views take it in order. A read at a position leaves the cursor there.
    const continued = await read([2, 5])
    const positional = await read([2, 2], 1)
    return { atCursor, continued, positional, afterPositional: await read([1]) }
  } finally {
    await call((done) => { fs.close(fd, done) })
  }
}

async function copyCase (): Promise<NonNullable<FsSurfaceResults['cp']>> {
  const asked: string[] = []
  // The time the copy must keep is set here, so the case holds on its own.
  await call((done) => { fs.utimes(at('tree/a.txt'), 1_500_000_000, new Date(1_600_000_000_000), done) })
  await call((done) => {
    fs.cp(at('tree'), at('copied'), {
      recursive: true,
      preserveTimestamps: true,
      // The folders are asked about too, and a file the filter refuses is not copied.
      filter: (source) => { asked.push(path.relative(at('tree'), source)); return !source.endsWith('.md') }
    }, done)
  })
  const preserved = await call<fs.Stats>((done) => { fs.stat(at('copied/a.txt'), done) })
  return { filtered: { tree: await walk(at('copied')), asked: asked.sort(), preservedMtimeMs: preserved.mtimeMs } }
}

async function copySyncCase (): Promise<NonNullable<FsSurfaceResults['cp']>> {
  // The source has a time of its own, so a copy that does not ask for it can be told from one that kept it.
  await call((done) => { fs.utimes(at('tree/a.txt'), 1_500_000_000, new Date(1_600_000_000_000), done) })
  fs.cpSync(at('tree'), at('copied-sync'), { recursive: true })
  const fresh = await call<fs.Stats>((done) => { fs.stat(at('copied-sync/a.txt'), done) })
  return {
    synchronous: {
      tree: await walk(at('copied-sync')),
      text: await fs.promises.readFile(at('copied-sync/sub/deeper/d.txt'), 'utf8'),
      freshTime: fresh.mtimeMs !== 1_600_000_000_000
    }
  }
}

async function truncateCase (): Promise<NonNullable<FsSurfaceResults['truncate']>> {
  const file = at('data/cut.bin')
  await put('data/cut.bin', 'abcdefghij')
  await call((done) => { fs.truncate(file, 4, done) })
  const shorter = await fs.promises.readFile(file, 'utf8')
  await call((done) => { fs.truncate(file, 6, done) })
  const longer = [...await fs.promises.readFile(file)]
  await call((done) => { fs.truncate(file, done) })
  return {
    shorter,
    longer,
    none: (await fs.promises.stat(file)).size,
    missing: await failure(async () => { await call((done) => { fs.truncate(at('data/not-there.bin'), 1, done) }) })
  }
}

async function existsCase (): Promise<NonNullable<FsSurfaceResults['exists']>> {
  const answer = async (name: string): Promise<{ exists: boolean, argumentCount: number }> => await new Promise((resolve) => {
    fs.exists(at(name), (...answered: [boolean]) => { resolve({ exists: answered[0], argumentCount: answered.length }) })
  })
  const file = await answer('tree/a.txt')
  const missing = await answer('tree/not-there.txt')
  return { file: file.exists, missing: missing.exists, argumentCount: file.argumentCount }
}

/** What two names of one file answer, once `link` and `linkSync` made them. */
async function sharedFile (source: string, second: string): Promise<SharedFile> {
  const [first, other] = [await fs.promises.stat(at(source)), await fs.promises.stat(at(second))]
  await fs.promises.writeFile(at(second), 'written through the second name')
  const throughFirst = await fs.promises.readFile(at(source), 'utf8')
  await fs.promises.unlink(at(source))
  const left = await fs.promises.readFile(at(second), 'utf8')
  fs.linkSync(at(second), at('links/synchronous-name.txt'))
  return {
    nlink: [first.nlink, other.nlink],
    sameIno: first.ino === other.ino,
    throughFirst,
    left,
    linkCountLeft: (await fs.promises.stat(at(second))).nlink,
    synchronous: fs.readFileSync(at('links/synchronous-name.txt'), 'utf8')
  }
}

async function linkCase (): Promise<NonNullable<FsSurfaceResults['link']>> {
  await put('links/source.txt', 'linked')
  await put('links/taken.txt', 'in the way')
  const failed = await call((done) => { fs.link(at('links/source.txt'), at('links/second-name.txt'), done) }).then(() => null, (error: NodeJS.ErrnoException) => error)
  const exists = async (name: string): Promise<boolean> => await new Promise((resolve) => { fs.exists(at(name), resolve) })
  const madeNothing = !(await exists('links/second-name.txt'))
  const missingSource = await failure(async () => { await call((done) => { fs.link(at('links/not-there.txt'), at('links/other.txt'), done) }) })
  const taken = await failure(async () => { await call((done) => { fs.link(at('links/source.txt'), at('links/taken.txt'), done) }) })
  return {
    code: failed === null ? 'no error' : codeOf(failed),
    syscall: failed?.syscall ?? '',
    names: failed !== null && failed.message.includes(at('links/source.txt')) && failed.message.includes(at('links/second-name.txt')),
    madeNothing,
    missingSource,
    taken,
    // A path that is not a string, a Buffer or a URL is refused at once, before any file is looked at.
    badExistingPath: raises(() => { fs.link(5 as unknown as string, at('links/other.txt'), () => {}) }),
    badNewPath: raises(() => { fs.link(at('links/source.txt'), 5 as unknown as string, () => {}) }),
    shared: failed === null ? await sharedFile('links/source.txt', 'links/second-name.txt') : null
  }
}

async function blobCase (): Promise<NonNullable<FsSurfaceResults['blob']>> {
  const blob = await fs.openAsBlob(at('tree/sub/c.txt'))
  const typed = await fs.openAsBlob(at('tree/sub/c.txt'), { type: 'text/plain' })
  return {
    isBlob: blob instanceof Blob,
    size: blob.size,
    text: await blob.text(),
    type: blob.type,
    typed: typed.type,
    missing: await failure(async () => await fs.openAsBlob(at('tree/not-there.txt')))
  }
}

async function constantsCase (): Promise<NonNullable<FsSurfaceResults['constants']>> {
  const constants = fs.constants as unknown as Record<string, number>
  const keys = Object.keys(constants).sort()
  return { keys, values: Object.fromEntries(keys.map((name) => [name, constants[name] as number])) }
}

/** A fresh folder for a run, and the tree the part reads. */
async function begin (): Promise<void> {
  root = `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  await makeTree()
}

/** The cases that read the tree and leave it as it was, but for the times `utimes` sets. */
async function runTree (): Promise<FsSurfaceResults> {
  await begin()
  return {
    root,
    names: await attempt(namesCase),
    classes: await attempt(classesCase),
    utimes: await attempt(utimesCase),
    glob: await attempt(globCase),
    exists: await attempt(existsCase),
    blob: await attempt(blobCase),
    constants: await attempt(constantsCase)
  }
}

/** `cp` with `filter` and `preserveTimestamps`: the asynchronous copy of the tree, which is the most calls of any case. */
async function runCopy (): Promise<FsSurfaceResults> {
  await begin()
  return { root, cp: await attempt(copyCase) }
}

/** `cpSync`, and the cases that work on files of their own. */
async function runRest (): Promise<FsSurfaceResults> {
  await begin()
  return {
    root,
    cp: await attempt(copySyncCase),
    readv: await attempt(readvCase),
    truncate: await attempt(truncateCase),
    link: await attempt(linkCase)
  }
}

/** A part as the page offers it: what it answers, or the stack of what threw outside every step. */
const offered = (part: () => Promise<FsSurfaceResults>) => async (): Promise<FsSurfaceResults> => {
  try { return await part() } catch (error) { return { error: String((error as Error)?.stack ?? error) } }
}

/** The page global: one function for each part, which the spec runs at an origin of its own. */
export interface FsSurfaceParts { readonly tree: () => Promise<FsSurfaceResults>, readonly copy: () => Promise<FsSurfaceResults>, readonly rest: () => Promise<FsSurfaceResults> }

;(globalThis as unknown as { fsSurfaceE2e: FsSurfaceParts }).fsSurfaceE2e = { tree: offered(runTree), copy: offered(runCopy), rest: offered(runRest) }
