// Bundled against the shim by ./e2e-node-fs-path-os.test.ts into the fixture app's page script: the parts of `path` a
// Node program uses to work with a Windows path or a glob: `path.win32` (`join`, `resolve` of a drive path, `sep`,
// `parse`, `format`), `matchesGlob`, `format` adding the dot, `_makeLong`, and the `TypeError` a non-string argument
// raises. Node 24 gives the same answers to every case.

import * as path from 'path'

/** What a step answered, or why it threw: `String(error)` carries the error's name and message. */
type Outcome<T> = T | { error: string }

interface Raised { readonly name: string, readonly code: string, readonly message: string }

export interface PathSurfaceResults {
  /** `path.win32` on a Windows path: joined, resolved on a drive, made relative, and the separators it uses. */
  readonly win32?: Outcome<{
    join: string
    resolve: string
    resolveOtherDrive: string
    relative: string
    normalize: string
    sep: string
    delimiter: string
    isAbsolute: boolean[]
    basename: string
  }>
  /** `path.win32.parse` of a path with a drive, and `parse` of a POSIX path, which `format` rebuilds. */
  readonly parse?: Outcome<{ win32: Record<string, string>, posix: Record<string, string>, rebuilt: string }>
  /** `matchesGlob` on both flavours, for a match, a miss and a pattern that crosses folders. */
  readonly matchesGlob?: Outcome<{ posix: boolean[], win32: boolean[] }>
  /** `format` with an extension that has no dot, one that has, and `base` beside `name` and `ext`. */
  readonly format?: Outcome<{ addsDot: string, keepsDot: string, baseWins: string, rootOnly: string, win32: string }>
  /** `_makeLong` and `toNamespacedPath` of a path on each flavour. */
  readonly makeLong?: Outcome<{ posix: string, win32: string, win32Unc: string, sameAsNamespaced: boolean }>
  /** What a non-string argument raises, for each of several calls. */
  readonly invalidArgType?: Outcome<Record<string, Raised>>
  readonly error?: string
}

async function attempt<T> (step: () => T | Promise<T>): Promise<Outcome<T>> {
  try { return await step() } catch (error) { return { error: String(error) } }
}

/** What `step` throws, as its class name, `code` and message. */
function raised (step: () => unknown): Raised {
  try {
    step()
    return { name: 'none', code: 'none', message: 'did not throw' }
  } catch (error) {
    const thrown = error as { name?: string, code?: string, message?: string }
    return { name: thrown.name ?? '', code: thrown.code ?? '', message: thrown.message ?? '' }
  }
}

const win = path.win32

type Call = (...args: unknown[]) => unknown
/** `path`'s functions as one calls them with a wrong argument, which their types refuse. */
interface Loose { join: Call, basename: Call, resolve: Call, parse: Call, extname: Call, format: Call, matchesGlob: Call }

function win32Case (): NonNullable<PathSurfaceResults['win32']> {
  return {
    join: win.join('C:\\users', 'me', '..', 'you', 'notes.txt'),
    resolve: win.resolve('C:\\foo\\bar', '..\\baz', 'file.txt'),
    resolveOtherDrive: win.resolve('C:\\foo', 'D:\\bar', '..\\baz'),
    relative: win.relative('C:\\a\\b\\c', 'C:\\a\\d'),
    normalize: win.normalize('C:/a//b/./../c/'),
    sep: win.sep,
    delimiter: win.delimiter,
    isAbsolute: [win.isAbsolute('C:\\x'), win.isAbsolute('\\\\server\\share'), win.isAbsolute('C:x'), win.isAbsolute('x\\y')],
    basename: win.basename('C:\\a\\b\\file.tar.gz', '.gz')
  }
}

function parseCase (): NonNullable<PathSurfaceResults['parse']> {
  const parsed = win.parse('C:\\path\\dir\\file.txt')
  return {
    win32: { ...parsed },
    posix: { ...path.posix.parse('/home/user/dir/file.txt') },
    rebuilt: win.format(parsed)
  }
}

function matchesGlobCase (): NonNullable<PathSurfaceResults['matchesGlob']> {
  return {
    posix: [
      path.matchesGlob('/foo/bar', '/foo/*'),
      path.matchesGlob('/foo/bar/baz', '/foo/*'),
      path.matchesGlob('/foo/bar/baz', '/foo/**'),
      path.matchesGlob('/foo/bar.txt', '/foo/*.{txt,md}'),
      path.matchesGlob('/foo/bar.js', '/foo/*.{txt,md}'),
      path.posix.matchesGlob('/a/b/c.ts', '/a/**/*.ts')
    ],
    win32: [
      win.matchesGlob('C:\\foo\\bar', 'C:\\foo\\*'),
      win.matchesGlob('C:\\foo\\bar\\baz', 'C:\\foo\\*'),
      win.matchesGlob('C:\\foo\\bar\\baz.txt', 'C:\\foo\\**\\*.txt')
    ]
  }
}

function formatCase (): NonNullable<PathSurfaceResults['format']> {
  return {
    addsDot: path.format({ dir: '/home/user', name: 'file', ext: 'txt' }),
    keepsDot: path.format({ dir: '/home/user', name: 'file', ext: '.txt' }),
    baseWins: path.format({ root: '/', base: 'file.txt', name: 'ignored', ext: '.ignored' }),
    rootOnly: path.format({ root: '/', name: 'file', ext: '.txt' }),
    win32: win.format({ dir: 'C:\\users', name: 'file', ext: 'js' })
  }
}

function makeLongCase (): NonNullable<PathSurfaceResults['makeLong']> {
  const internals = path as unknown as { _makeLong: (path: string) => string, toNamespacedPath: (path: string) => string }
  const winInternals = win as unknown as { _makeLong: (path: string) => string }
  return {
    posix: internals._makeLong('/a/b'),
    win32: winInternals._makeLong('C:\\a\\b'),
    win32Unc: winInternals._makeLong('\\\\server\\share\\dir'),
    sameAsNamespaced: winInternals._makeLong('C:\\a\\b') === win.toNamespacedPath('C:\\a\\b')
  }
}

function invalidArgTypeCase (): NonNullable<PathSurfaceResults['invalidArgType']> {
  const anything = path as unknown as Loose
  return {
    joinNumber: raised(() => anything.join('a', 1)),
    basenameNull: raised(() => anything.basename(null)),
    resolveUndefined: raised(() => anything.resolve('a', undefined)),
    parseObject: raised(() => anything.parse({})),
    extnameNothing: raised(() => anything.extname()),
    win32JoinArray: raised(() => (win as unknown as Loose).join(['C:\\a'])),
    formatString: raised(() => anything.format('/a/b')),
    basenameExt: raised(() => anything.basename('/a/b', 5)),
    matchesGlobGlob: raised(() => anything.matchesGlob('/a', 1))
  }
}

;(globalThis as unknown as { pathSurfaceE2e: { run: () => Promise<PathSurfaceResults> } }).pathSurfaceE2e = {
  run: async () => {
    try {
      return {
        win32: await attempt(win32Case),
        parse: await attempt(parseCase),
        matchesGlob: await attempt(matchesGlobCase),
        format: await attempt(formatCase),
        makeLong: await attempt(makeLongCase),
        invalidArgType: await attempt(invalidArgTypeCase)
      }
    } catch (error) { return { error: String((error as Error)?.stack ?? error) } }
  }
}
