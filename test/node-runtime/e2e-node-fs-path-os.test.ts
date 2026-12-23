// What a Node program counts on from `fs`, `fs/promises`, `path` and `os`, from a bundled page: the `Stats` and `Dirent`
// classes, `utimes`, `glob`, `readv`, `cp` and the rest of `fs`'s names; a `FileHandle`'s `readv`, `readLines`,
// `createReadStream` and `readableWebStream`; `path.win32`, `matchesGlob`, `format` and its argument errors; and what `os`
// says about the system. One launch runs every case; each module has its own test, so a failure names the row.
//
// Each category runs at an origin of its own, and `fs` at three. The broker gives every origin a budget of control calls (a
// bucket of 200, refilled at 100 a second) and refuses a call past it with the code `limit`, "this origin is calling too
// frequently". The `fs` cases make about 260 calls together, and a fast machine makes them faster than the bucket refills,
// so no origin runs more than a part of them. A refusal is not always thrown: `readdir` with `withFileTypes` answers an entry
// that is neither file nor folder when the `stat` of it is refused, so a listing of such entries means the budget is spent.
//
// Run with `npm run test:e2e`, or directly:
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/node-runtime/e2e-node-fs-path-os.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { evaluateRetrying, HERMETIC_RESOLVER } from '../support/smoke-helpers.mjs'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { bundleForApp, serveApp } from './pinned-app.js'
import type { FsSurfaceParts, FsSurfaceResults, Raised } from './fs-surface-entry.js'
import type { FsPromisesHandleResults } from './fs-promises-handle-entry.js'
import type { PathSurfaceResults } from './path-surface-entry.js'
import type { OsSurfaceResults } from './os-surface-entry.js'
import type { Manifest } from '../../src/contracts/index.js'

let app: ElectronApplication | undefined
let treeResults: FsSurfaceResults
let copyResults: FsSurfaceResults
let restResults: FsSurfaceResults
let fsResults: FsSurfaceResults
let promisesResults: FsPromisesHandleResults
let pathResults: PathSurfaceResults
let osResults: OsSurfaceResults
let detail = ''

/** The bundled page script of an entry file next to this spec. */
const bundled = async (entry: string): Promise<Uint8Array> => await bundleForApp(fileURLToPath(new URL(entry, import.meta.url)))

/** `bundle` served as a fixture app of its own at `name`, and the page showing it once its `global` is set. */
async function openFixture (name: string, global: string, bundle: Uint8Array): Promise<Awaited<ReturnType<typeof navigateToFixture>>> {
  const origin = `https://node-${name}-e2e.orivon.test`
  const title = `node ${name} fixture`
  const manifest: Manifest = {
    orivonApiVersion: 0,
    id: `app.orivon.node-${name}-e2e`,
    name: `node ${name} e2e fixture`,
    version: '1.0.0',
    entry: 'index.html',
    assets: ['page.js'],
    capabilities: { fs: { quotaBytes: 262_144 } }
  }
  const html = `<!doctype html><html><head><title>${title}</title><script src="/page.js"></script></head><body><h1>${title}</h1></body></html>`
  const files = { '/index.html': new TextEncoder().encode(html), '/page.js': bundle }
  const served = await serveApp(app as ElectronApplication, origin, manifest, 'fs', files)
  expect(served, `the ${name} fixture is granted fs and registered for serving`).toEqual({ granted: true, registered: true })
  const view = await navigateToFixture(app as ElectronApplication, `${origin}/`, title)
  await waitForPageGlobal(view, global)
  return view
}

beforeAll(async () => {
  app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
  type Global = Record<string, { run: () => Promise<unknown> }>
  // One bundle of the `fs` page script, served at three origins: each runs one part of its cases.
  const fsBundle = await bundled('./fs-surface-entry.ts')
  let view = await openFixture('fs-tree', 'fsSurfaceE2e', fsBundle)
  treeResults = await evaluateRetrying(view, async () => await (globalThis as unknown as { fsSurfaceE2e?: FsSurfaceParts }).fsSurfaceE2e?.tree(), 120_000)
  view = await openFixture('fs-copy', 'fsSurfaceE2e', fsBundle)
  copyResults = await evaluateRetrying(view, async () => await (globalThis as unknown as { fsSurfaceE2e?: FsSurfaceParts }).fsSurfaceE2e?.copy(), 120_000)
  view = await openFixture('fs-rest', 'fsSurfaceE2e', fsBundle)
  restResults = await evaluateRetrying(view, async () => await (globalThis as unknown as { fsSurfaceE2e?: FsSurfaceParts }).fsSurfaceE2e?.rest(), 120_000)
  view = await openFixture('fs-promises', 'fsPromisesHandleE2e', await bundled('./fs-promises-handle-entry.ts'))
  promisesResults = await evaluateRetrying(view, async () => await (globalThis as unknown as Global).fsPromisesHandleE2e?.run(), 120_000)
  view = await openFixture('path', 'pathSurfaceE2e', await bundled('./path-surface-entry.ts'))
  pathResults = await evaluateRetrying(view, async () => await (globalThis as unknown as Global).pathSurfaceE2e?.run(), 120_000)
  view = await openFixture('os', 'osSurfaceE2e', await bundled('./os-surface-entry.ts'))
  osResults = await evaluateRetrying(view, async () => await (globalThis as unknown as Global).osSurfaceE2e?.run(), 120_000)
  // Every case ran in one part but `cp`, whose two halves ran in two; the folder the listings name is the tree part's.
  const failed = [treeResults, copyResults, restResults].map((part) => part.error).find((error) => error !== undefined)
  fsResults = { ...restResults, ...copyResults, ...treeResults, cp: { ...copyResults.cp, ...restResults.cp }, ...(failed === undefined ? {} : { error: failed }) }
  detail = JSON.stringify({ fsTree: treeResults, fsCopy: copyResults, fsRest: restResults, fsPromises: promisesResults, path: pathResults, os: osResults })
}, 300_000)

// Six app pages are open when the launch closes, so closing takes longer than the default hook time on a loaded runner.
afterAll(async () => {
  if (app !== undefined) await closeElectronApp(app)
  expect(await assertNoElectronSurvivors()).toEqual([])
}, 60_000)

/** The names Node 24's `fs` exports on Linux: `lchmod` and `lchmodSync` are among them as keys, though Node on Linux leaves them undefined. */
const NODE_FS_NAMES = `Dir Dirent FileReadStream FileWriteStream ReadStream Stats Utf8Stream WriteStream _toUnixTimestamp access
  accessSync appendFile appendFileSync chmod chmodSync chown chownSync close closeSync constants copyFile copyFileSync cp cpSync
  createReadStream createWriteStream exists existsSync fchmod fchmodSync fchown fchownSync fdatasync fdatasyncSync fstat fstatSync
  fsync fsyncSync ftruncate ftruncateSync futimes futimesSync glob globSync lchmod lchmodSync lchown lchownSync link linkSync lstat
  lstatSync lutimes lutimesSync mkdir mkdirSync mkdtemp mkdtempDisposableSync mkdtempSync open openAsBlob openSync opendir
  opendirSync promises read readFile readFileSync readSync readdir readdirSync readlink readlinkSync readv readvSync realpath
  realpathSync rename renameSync rm rmSync rmdir rmdirSync stat statSync statfs statfsSync symlink symlinkSync truncate
  truncateSync unlink unlinkSync unwatchFile utimes utimesSync watch watchFile write writeFile writeFileSync writeSync writev
  writevSync`.split(/\s+/)

/** Every key of Node 24's `fs.constants` on Linux, with its value. */
const NODE_FS_CONSTANTS: Record<string, number> = {
  COPYFILE_EXCL: 1, COPYFILE_FICLONE: 2, COPYFILE_FICLONE_FORCE: 4, F_OK: 0, O_APPEND: 1024, O_CREAT: 64, O_DIRECT: 16384,
  O_DIRECTORY: 65536, O_DSYNC: 4096, O_EXCL: 128, O_NOATIME: 262144, O_NOCTTY: 256, O_NOFOLLOW: 131072, O_NONBLOCK: 2048,
  O_RDONLY: 0, O_RDWR: 2, O_SYNC: 1052672, O_TRUNC: 512, O_WRONLY: 1, R_OK: 4, S_IFBLK: 24576, S_IFCHR: 8192, S_IFDIR: 16384,
  S_IFIFO: 4096, S_IFLNK: 40960, S_IFMT: 61440, S_IFREG: 32768, S_IFSOCK: 49152, S_IRGRP: 32, S_IROTH: 4, S_IRUSR: 256,
  S_IRWXG: 56, S_IRWXO: 7, S_IRWXU: 448, S_IWGRP: 16, S_IWOTH: 2, S_IWUSR: 128, S_IXGRP: 8, S_IXOTH: 1, S_IXUSR: 64,
  UV_DIRENT_BLOCK: 7, UV_DIRENT_CHAR: 6, UV_DIRENT_DIR: 2, UV_DIRENT_FIFO: 4, UV_DIRENT_FILE: 1, UV_DIRENT_LINK: 3,
  UV_DIRENT_SOCKET: 5, UV_DIRENT_UNKNOWN: 0, UV_FS_COPYFILE_EXCL: 1, UV_FS_COPYFILE_FICLONE: 2, UV_FS_COPYFILE_FICLONE_FORCE: 4,
  UV_FS_O_FILEMAP: 0, UV_FS_SYMLINK_DIR: 1, UV_FS_SYMLINK_JUNCTION: 2, W_OK: 2, X_OK: 1
}

const rootOf = (results: { root?: string }): string => {
  expect(results.root, detail).toMatch(/^run-/)
  return results.root as string
}

/** Whether the installed shim makes hard links: the support table of one that does not says `link` fails `EPERM`. */
function hasHardLinks (): boolean {
  const path = createRequire(import.meta.url).resolve('@orivon/shim/support.json')
  const table = JSON.parse(readFileSync(path, 'utf8')) as { modules: Array<{ runtime: string, name: string, rows: Array<{ note: string, members: string[] }> }> }
  const row = table.modules.find((entry) => entry.runtime === 'node' && entry.name === 'fs')?.rows.find((entry) => entry.members.includes('link'))
  if (row === undefined) throw new Error('the shim\'s support table has no row for fs.link')
  return !row.note.startsWith('Fail with `EPERM`')
}

it('[app:node-fs-stats-glob-readv-and-cp-answer-as-node-does] fs has every name Node 24 has, and Stats, Dirent, utimes, glob, readv, cp, truncate, exists, link, openAsBlob and constants answer as Node does', () => {
  expect(fsResults.error, detail).toBeUndefined()
  const root = rootOf(fsResults)
  // No export of Node 24's `fs` is missing, and each is a function but the two objects, `constants` and `promises` (`lchmod` and `lchmodSync` are functions here, which Node on Linux leaves undefined).
  const exported = fsResults.names as { names: string[], notFunctions: string[] }
  expect(exported.names, detail).toEqual(expect.arrayContaining(NODE_FS_NAMES))
  expect(exported.notFunctions.filter((name) => NODE_FS_NAMES.includes(name)), detail).toEqual(['constants', 'promises'])
  // `stat` answers an `fs.Stats` and `readdir` with file types `fs.Dirent`s; the bigint form is a `BigIntStats` (which `fs` does not export, and which is not a `Stats`).
  expect(fsResults.classes).toEqual({
    classTypes: ['function', 'function'],
    stats: { isStats: true, className: 'Stats', size: 5, file: true, directory: false, link: false, mtimeIsDate: true },
    bigint: { isStats: false, className: 'BigIntStats', sizeType: 'bigint', size: '5', mtimeMsType: 'bigint', mtimeNsType: 'bigint', msIsNanosecondsOverAMillion: true, file: true },
    dirents: ['a.txt', 'b.md', 'empty', 'sub'].map((name) => ({ name, isDirent: true, file: name.includes('.'), directory: !name.includes('.'), parentPath: `${root}/tree` }))
  })
  // 1_500_000_000 s and a Date of 1_600_000_000_000 ms: the times `stat` answers next.
  expect(fsResults.utimes).toEqual({ atimeMs: 1_500_000_000_000, mtimeMs: 1_600_000_000_000, mtime: '2020-09-13T12:26:40.000Z', missing: 'ENOENT' })
  expect(fsResults.glob).toEqual({
    pattern: ['a.txt', 'sub/c.txt', 'sub/deeper/d.txt'],
    patterns: ['b.md', 'sub/e.md'],
    // The function leaves out `sub`, so nothing under it is walked.
    excluded: ['a.txt'],
    entries: [{ name: 'c.txt', file: true, directory: false }, { name: 'deeper', file: false, directory: true }, { name: 'e.md', file: true, directory: false }],
    callback: ['a.txt', 'sub/c.txt', 'sub/deeper/d.txt'],
    promise: ['a.txt', 'sub/c.txt', 'sub/deeper/d.txt']
  })
  // 'abcdefghij': 'abc' and 'defg' at the cursor, then 'hij' (the views fill in order and the rest stays empty) from where it stopped; a read at position 1 leaves the cursor at 10, so the last finds the end.
  expect(fsResults.readv).toEqual({
    atCursor: { bytesRead: 7, texts: ['abc', 'defg'], sameBuffers: true },
    continued: { bytesRead: 3, texts: ['hi', 'j....'], sameBuffers: true },
    positional: { bytesRead: 4, texts: ['bc', 'de'], sameBuffers: true },
    afterPositional: { bytesRead: 0, texts: ['.'], sameBuffers: true }
  })
  // The filter is asked about the folder itself ('') and every entry under it, and `.md` files are refused; the copy keeps the time `utimes` set, and a copy that does not ask for it does not.
  expect(fsResults.cp).toEqual({
    filtered: {
      tree: ['a.txt', 'empty/', 'sub/', 'sub/c.txt', 'sub/deeper/', 'sub/deeper/d.txt'],
      asked: ['', 'a.txt', 'b.md', 'empty', 'sub', 'sub/c.txt', 'sub/deeper', 'sub/deeper/d.txt', 'sub/e.md'],
      preservedMtimeMs: 1_600_000_000_000
    },
    synchronous: { tree: ['a.txt', 'b.md', 'empty/', 'sub/', 'sub/c.txt', 'sub/deeper/', 'sub/deeper/d.txt', 'sub/e.md'], text: 'delta', freshTime: true }
  })
  expect(fsResults.truncate).toEqual({ shorter: 'abcd', longer: [97, 98, 99, 100, 0, 0], none: 0, missing: 'ENOENT' })
  expect(fsResults.exists).toEqual({ file: true, missing: false, argumentCount: 1 })
  // As in Node, the second name is the same file; a shim with no hard links (its support table) fails `EPERM` and makes none. Node refuses an argument that is no path before it looks at a file.
  const notAPath = (name: string): Raised => ({ threw: true, name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: `The "${name}" argument must be of type string or an instance of Buffer or URL. Received type number (5)` })
  const written = 'written through the second name'
  const made = hasHardLinks()
    ? { code: 'no error', syscall: '', names: false, madeNothing: false, shared: { nlink: [2, 2], sameIno: true, throughFirst: written, left: written, linkCountLeft: 2, synchronous: written } }
    : { code: 'EPERM', syscall: 'link', names: true, madeNothing: true, shared: null }
  expect(fsResults.link).toEqual({
    ...made,
    missingSource: 'ENOENT',
    taken: 'EEXIST',
    badExistingPath: notAPath('existingPath'),
    badNewPath: notAPath('newPath')
  })
  expect(fsResults.blob).toEqual({ isBlob: true, size: 5, text: 'gamma', type: '', typed: 'text/plain', missing: 'ERR_INVALID_ARG_VALUE' })
  expect(fsResults.constants).toEqual({ keys: Object.keys(NODE_FS_CONSTANTS).sort(), values: NODE_FS_CONSTANTS })
})

it('[app:node-fs-promises-filehandle-readv-readlines-and-streams] a FileHandle from fs.promises.open has readv, readLines, createReadStream, readableWebStream, utimes and stat, its fd is -1 once closed, and fs.promises.opendir with recursive yields fs.Dirents of a nested tree', () => {
  expect(promisesResults.error, detail).toBeUndefined()
  expect(promisesResults.descriptor).toEqual({ openIsNumber: true, openIsNotNegative: true, closed: -1, readAfterClose: 'EBADF' })
  // 'abcdefghij': 'abc' and 'defg' at the cursor (which moves to 7), 'bc' and 'de' at position 1 (which leaves it), then 'hij' where the cursor stopped.
  expect(promisesResults.readv).toEqual({
    atCursor: { bytesRead: 7, texts: ['abc', 'defg'], sameBuffers: true },
    positional: { bytesRead: 4, texts: ['bc', 'de'], sameBuffers: true },
    atEnd: { bytesRead: 3, texts: ['hij..'], sameBuffers: true }
  })
  // The line endings are not part of a line, and a last line with none is a line; the loop closes the handle (and says so once).
  expect(promisesResults.readLines).toEqual({ lines: ['one', 'two', 'three', '', 'five'], lastWithoutNewline: ['first', 'last'], fdAfterLoop: -1, closeEvents: 1 })
  // `start` and `end` are inclusive byte offsets.
  expect(promisesResults.stream).toEqual({ isReadStream: true, text: 'abcdefghij', range: 'cdef', encoding: 'utf8' })
  expect(promisesResults.webStream).toEqual({ isReadableStream: true, text: 'abcdefghij', chunkTypes: ['[object Uint8Array]'] })
  expect(promisesResults.times).toEqual({ atimeMs: 1_500_000_000_000, mtimeMs: 1_600_000_000_000, pathMtimeMs: 1_600_000_000_000, size: 10, file: true, isStats: true })
  const entry = (path: string, directory: boolean): { path: string, isDirent: boolean, file: boolean, directory: boolean } => ({ path, isDirent: true, file: !directory, directory })
  expect(promisesResults.opendir).toEqual({
    entries: [entry('/a.txt', false), entry('/sub', true), entry('/sub/b.txt', false), entry('/sub/deeper', true), entry('/sub/deeper/c.txt', false)],
    isDir: true
  })
})

it('[app:node-path-win32-glob-format-and-argument-errors] path.win32 joins, resolves and parses a Windows path, matchesGlob and _makeLong answer as Node does, format adds the dot, and a non-string argument raises ERR_INVALID_ARG_TYPE with Node\'s message', () => {
  expect(pathResults.error, detail).toBeUndefined()
  expect(pathResults.win32).toEqual({
    join: 'C:\\users\\you\\notes.txt',
    resolve: 'C:\\foo\\baz\\file.txt',
    resolveOtherDrive: 'D:\\baz',
    relative: '..\\..\\d',
    normalize: 'C:\\a\\c\\',
    sep: '\\',
    delimiter: ';',
    isAbsolute: [true, true, false, false],
    basename: 'file.tar'
  })
  expect(pathResults.parse).toEqual({
    win32: { root: 'C:\\', dir: 'C:\\path\\dir', base: 'file.txt', ext: '.txt', name: 'file' },
    posix: { root: '/', dir: '/home/user/dir', base: 'file.txt', ext: '.txt', name: 'file' },
    rebuilt: 'C:\\path\\dir\\file.txt'
  })
  expect(pathResults.matchesGlob).toEqual({ posix: [true, false, true, true, false, true], win32: [true, false, true] })
  expect(pathResults.format).toEqual({
    addsDot: '/home/user/file.txt',
    keepsDot: '/home/user/file.txt',
    baseWins: '/file.txt',
    rootOnly: '/file.txt',
    win32: 'C:\\users\\file.js'
  })
  expect(pathResults.makeLong).toEqual({ posix: '/a/b', win32: '\\\\?\\C:\\a\\b', win32Unc: '\\\\?\\UNC\\server\\share\\dir', sameAsNamespaced: true })
  const invalid = (message: string): { name: string, code: string, message: string } => ({ name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message })
  expect(pathResults.invalidArgType).toEqual({
    joinNumber: invalid('The "path" argument must be of type string. Received type number (1)'),
    basenameNull: invalid('The "path" argument must be of type string. Received null'),
    resolveUndefined: invalid('The "paths[1]" argument must be of type string. Received undefined'),
    parseObject: invalid('The "path" argument must be of type string. Received an instance of Object'),
    extnameNothing: invalid('The "path" argument must be of type string. Received undefined'),
    win32JoinArray: invalid('The "path" argument must be of type string. Received an instance of Array'),
    formatString: invalid('The "pathObject" argument must be of type object. Received type string (\'/a/b\')'),
    basenameExt: invalid('The "suffix" argument must be of type string. Received type number (5)'),
    matchesGlobGlob: invalid('The "pattern" argument must be of type string. Received type number (1)')
  })
})

it('[app:node-os-user-system-constants-and-priority] os.userInfo, version, machine, constants, devNull, getPriority and setPriority answer in Node\'s shapes (a user that is not root, a system that agrees with platform and arch, Node\'s errno, signal and priority numbers, Node\'s argument errors), and EOL cannot be assigned', () => {
  expect(osResults.error, detail).toBeUndefined()
  // Orivon answers one fixed user, not the system's: an ordinary one (not root), whose home is `os.homedir()` and whose fields honour `encoding`.
  expect(osResults.userInfo).toEqual({
    keys: ['gid', 'homedir', 'shell', 'uid', 'username'],
    types: { uid: 'Number', gid: 'Number', username: 'String', homedir: 'String', shell: 'String' },
    sameHomedir: true,
    notRoot: true,
    values: { uid: 1000, gid: 1000, username: 'user', shell: '/bin/sh' },
    bufferTypes: { uid: 'number', gid: 'number', username: 'bytes', homedir: 'bytes', shell: 'bytes' },
    utf8Same: true
  })
  expect(osResults.system).toEqual({ platform: 'linux', arch: 'x64', type: 'Linux', machine: 'x86_64', version: '#1 SMP PREEMPT_DYNAMIC', endianness: 'LE' })
  expect(osResults.constants).toEqual({
    groups: ['UV_UDP_REUSEADDR', 'dlopen', 'errno', 'priority', 'signals'],
    signalCount: 33,
    errnoCount: 79,
    signals: { SIGHUP: 1, SIGINT: 2, SIGKILL: 9, SIGTERM: 15, SIGUSR1: 10 },
    errno: { EPERM: 1, ENOENT: 2, EACCES: 13, EEXIST: 17, EADDRINUSE: 98, ECONNREFUSED: 111 },
    priority: { PRIORITY_LOW: 19, PRIORITY_BELOW_NORMAL: 10, PRIORITY_NORMAL: 0, PRIORITY_ABOVE_NORMAL: -7, PRIORITY_HIGH: -14, PRIORITY_HIGHEST: -20 },
    udp: 4,
    dlopen: { RTLD_LAZY: 1, RTLD_NOW: 2, RTLD_GLOBAL: 256, RTLD_LOCAL: 0 }
  })
  expect(osResults.devNull).toBe('/dev/null')
  // Orivon's: every process has the priority 0, and `setPriority` checks its arguments, answers `undefined` and keeps none.
  expect(osResults.priority).toEqual({ none: 0, zero: 0, setReturns: 'undefined', afterSet: 0, oneArgument: 'undefined' })
  const range = (name: string, bounds: string, received: string): { name: string, code: string, message: string } => ({ name: 'RangeError', code: 'ERR_OUT_OF_RANGE', message: `The value of "${name}" is out of range. It must be ${bounds}. Received ${received}` })
  const type = (name: string, received: string): { name: string, code: string, message: string } => ({ name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: `The "${name}" argument must be of type number. Received ${received}` })
  expect(osResults.priorityArguments).toEqual({
    getString: type('pid', 'type string (\'a\')'),
    getFraction: range('pid', 'an integer', '1.5'),
    getOutOfRange: range('pid', '>= -2147483648 && <= 2147483647', '8_589_934_592'),
    setTooHigh: range('priority', '>= -20 && <= 19', '100'),
    setTooLow: range('priority', '>= -20 && <= 19', '-21'),
    setString: type('priority', 'type string (\'x\')'),
    setFractionPid: range('pid', 'an integer', '1.5'),
    setNullPid: type('pid', 'null')
  })
  expect(osResults.eol).toEqual({ value: '\n', writable: false, enumerable: true, setReturns: false, after: '\n' })
})
