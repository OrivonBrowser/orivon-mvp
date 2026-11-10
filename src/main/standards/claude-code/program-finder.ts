// Finds the Claude Code program on this computer and judges it before anything is started: it must be a native executable (by its first bytes,
// never its name), it must be the person's or root's with nobody else able to change it or the folders above it (where the system reports owners:
// README.md says what Windows leaves unchecked), and the version it reports must reach the floor. Each refusal is a fixed sentence that says which,
// and none names a path.
import { accessSync, closeSync, constants, openSync, readSync, realpathSync, statSync } from 'node:fs'
import { dirname, posix, win32 } from 'node:path'
import { childEnvironment } from './child-env.js'
import { HEADER_BYTES, NATIVE_FORMAT, formatOf } from './executable-format.js'
import type { ExecutableFormat } from './executable-format.js'
import { MIN_CLAUDE_CODE_VERSION, PREFLIGHT_TIMEOUT_MS } from './limits.js'
import type { RunProgram } from './run-program.js'

/** Where a program was found, in words that name no folder of the person's. */
export type PathKind = 'home-install' | 'package-manager' | 'on-path' | 'test-program'

export interface ProgramCandidate {
  readonly path: string
  readonly kind: PathKind
  /** Arguments the program is always given first. Only a test fixture has any. */
  readonly leadingArgs?: readonly string[]
  /**
   * Skips who owns the file and its folders; the file's own mode is still judged. Only a test fixture has it: the runtime that stands in for the program is
   * wherever the test runner's is, in folders no test controls, and a test run in a user namespace sees root's files as owned by no one.
   */
  readonly ownersUnchecked?: true
}

export type ProgramRefusalCode = 'not-found' | 'not-native' | 'not-runnable' | 'not-yours' | 'writable-by-others' | 'unreadable-version' | 'too-old'

export interface Program {
  readonly path: string
  readonly leadingArgs: readonly string[]
  readonly pathKind: PathKind
  readonly format: ExecutableFormat
  readonly version: string
}

export type FindResult = { readonly ok: true, readonly program: Program } | { readonly ok: false, readonly code: ProgramRefusalCode, readonly words: string }

export interface FinderDeps {
  readonly platform: NodeJS.Platform
  readonly env: NodeJS.ProcessEnv
  readonly home: string
  readonly run: RunProgram
  /** Replaces the places looked in. Every check still applies to each of them. */
  readonly candidates?: readonly ProgramCandidate[]
  /** The user the program is to belong to besides root; this process's own user when not given. A test seam: nothing outside a test gives it. */
  readonly uid?: number
  /** The ids that stand for root; `[0]` when not given. A test seam: a test run in a user namespace sees root's files as owned by an id that namespace does not map. */
  readonly rootUids?: readonly number[]
}

export const REFUSAL_WORDS: Readonly<Record<Exclude<ProgramRefusalCode, 'too-old'>, string>> = {
  'not-found': 'Claude Code was not found on this computer. Install it from Anthropic, sign in with your Claude plan, then connect again.',
  'not-native': 'The claude on this computer is a script that starts another program, not the program itself. Install the native Claude Code from Anthropic.',
  'not-runnable': 'The Claude Code on this computer cannot be started by Orivon.',
  'not-yours': 'The Claude Code on this computer, or a folder it is in, belongs to another user of it, so Orivon will not start it.',
  'writable-by-others': 'The Claude Code on this computer can be changed by other users of it, so Orivon will not start it.',
  'unreadable-version': 'Claude Code did not say which version it is, so Orivon will not start it.'
}

/** The version a program prints for `--version` ("2.1.296 (Claude Code)"), or undefined when the output is anything else. */
export function versionOf (output: string): string | undefined {
  return /^(\d{1,4}\.\d{1,4}\.\d{1,6}) \(Claude Code\)$/m.exec(output.trim())?.[1]
}

/** Negative when `a` is older than `b`. */
export function compareVersions (a: string, b: string): number {
  const left = a.split('.').map(Number)
  const right = b.split('.').map(Number)
  for (let at = 0; at < 3; at += 1) {
    const difference = (left[at] ?? 0) - (right[at] ?? 0)
    if (difference !== 0) return difference
  }
  return 0
}

/** The places the program is installed, best first: the installer's own, a package manager's, then every folder of the search path. */
export function candidatesFor (platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string): ProgramCandidate[] {
  const windows = platform === 'win32'
  const path = windows ? win32 : posix
  const name = windows ? 'claude.exe' : 'claude'
  const found: ProgramCandidate[] = []
  if (home !== '') found.push({ path: path.join(windows ? env['USERPROFILE'] ?? home : home, '.local', 'bin', name), kind: 'home-install' })
  if (windows) {
    const local = env['LOCALAPPDATA']
    if (local !== undefined && local !== '') found.push({ path: win32.join(local, 'Microsoft', 'WinGet', 'Links', name), kind: 'package-manager' })
  } else {
    found.push({ path: '/opt/homebrew/bin/claude', kind: 'package-manager' }, { path: '/usr/local/bin/claude', kind: 'package-manager' })
  }
  const searched = (windows ? env['Path'] ?? env['PATH'] : env['PATH']) ?? ''
  for (const folder of searched.split(windows ? ';' : ':')) {
    if (folder !== '' && path.isAbsolute(folder)) found.push({ path: path.join(folder, name), kind: 'on-path' })
  }
  return found
}

export interface FileFacts {
  readonly uid: number
  readonly mode: number
}

const GROUP_OR_OTHER_WRITE = 0o022
const OTHER_WRITE = 0o002
const STICKY = 0o1000

/**
 * Why others could change a program, or undefined when only `owners` (the person and root) can. The file must be theirs and not writable by its group or anyone; each
 * folder above it must be theirs and may be writable by its group (the administrators' folders of a package manager are) but not by anyone, unless
 * it is sticky, where a user cannot replace what another owns. Whose it is is said first.
 */
export function changeableByOthers (file: FileFacts, folders: readonly FileFacts[], owners: readonly number[]): 'not-yours' | 'writable-by-others' | undefined {
  const theirs = (facts: FileFacts): boolean => owners.includes(facts.uid)
  if (!theirs(file) || !folders.every(theirs)) return 'not-yours'
  if ((file.mode & GROUP_OR_OTHER_WRITE) !== 0) return 'writable-by-others'
  if (folders.some((folder) => (folder.mode & OTHER_WRITE) !== 0 && (folder.mode & STICKY) === 0)) return 'writable-by-others'
  return undefined
}

/** The facts about every folder from the one that holds `file` up to the root of the file system. */
function foldersAbove (file: string): FileFacts[] {
  const facts: FileFacts[] = []
  for (let folder = dirname(file); ; folder = dirname(folder)) {
    const { uid, mode } = statSync(folder)
    facts.push({ uid, mode })
    if (dirname(folder) === folder) return facts
  }
}

type Inspection = { readonly ok: true, readonly real: string, readonly format: ExecutableFormat } | { readonly ok: false, readonly code: ProgramRefusalCode }

function headOf (path: string): Uint8Array | undefined {
  let fd: number | undefined
  try {
    fd = openSync(path, 'r')
    const head = Buffer.alloc(HEADER_BYTES)
    const read = readSync(fd, head, 0, HEADER_BYTES, 0)
    return head.subarray(0, read)
  } catch {
    return undefined
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

/**
 * What a file is, after every link is followed: a regular file whose first bytes are this system's native format, that only the person (or root) may
 * change, in folders that only they may change (`changeableByOthers`). Windows reports no owner and no access list to Node, so the file is judged by
 * its header there.
 */
function inspect (path: string, platform: NodeJS.Platform, owners: readonly number[] | undefined, ownersUnchecked: boolean): Inspection {
  let real: string
  let file: FileFacts
  try {
    real = realpathSync(path)
    const stat = statSync(real)
    if (!stat.isFile()) return { ok: false, code: 'not-native' }
    file = { uid: stat.uid, mode: stat.mode }
  } catch {
    return { ok: false, code: 'not-found' }
  }
  const head = headOf(real)
  if (head === undefined) return { ok: false, code: 'not-runnable' }
  const format = formatOf(head)
  if (format === undefined || format !== NATIVE_FORMAT[platform]) return { ok: false, code: 'not-native' }
  if (platform !== 'win32') {
    let others: ReturnType<typeof changeableByOthers>
    try {
      if (owners === undefined) return { ok: false, code: 'not-runnable' }
      others = ownersUnchecked ? changeableByOthers(file, [], [file.uid]) : changeableByOthers(file, foldersAbove(real), owners)
    } catch {
      return { ok: false, code: 'not-runnable' }
    }
    if (others !== undefined) return { ok: false, code: others }
    try {
      accessSync(real, constants.X_OK)
    } catch {
      return { ok: false, code: 'not-runnable' }
    }
  }
  return { ok: true, real, format }
}

/** The order a refusal is reported in when no place passed: the furthest a place got. */
const FURTHEST: readonly ProgramRefusalCode[] = ['too-old', 'unreadable-version', 'not-yours', 'writable-by-others', 'not-runnable', 'not-native', 'not-found']

/** The first place whose program passes every check, or the refusal of the place that got furthest. */
export async function findProgram (deps: FinderDeps): Promise<FindResult> {
  const places = deps.candidates ?? candidatesFor(deps.platform, deps.env, deps.home)
  const env = childEnvironment(deps.env, deps.platform)
  const person = deps.uid ?? process.getuid?.()
  const owners = person === undefined ? undefined : [person, ...(deps.rootUids ?? [0])]
  const seen = new Set<string>()
  const refusals: Array<{ code: ProgramRefusalCode, words: string }> = []
  for (const place of places) {
    const checked = inspect(place.path, deps.platform, owners, place.ownersUnchecked === true)
    if (!checked.ok) {
      if (checked.code !== 'not-found') refusals.push({ code: checked.code, words: REFUSAL_WORDS[checked.code as Exclude<ProgramRefusalCode, 'too-old'>] })
      continue
    }
    if (seen.has(checked.real)) continue
    seen.add(checked.real)
    const leadingArgs = place.leadingArgs ?? []
    const said = await deps.run(checked.real, [...leadingArgs, '--version'], { env, timeoutMs: PREFLIGHT_TIMEOUT_MS })
    const version = said.ok ? versionOf(said.stdout) : undefined
    if (version === undefined) {
      refusals.push({ code: 'unreadable-version', words: REFUSAL_WORDS['unreadable-version'] })
      continue
    }
    if (compareVersions(version, MIN_CLAUDE_CODE_VERSION) < 0) {
      refusals.push({ code: 'too-old', words: `This Claude Code is version ${version}; Orivon needs ${MIN_CLAUDE_CODE_VERSION} or later. Update Claude Code, then connect again.` })
      continue
    }
    return { ok: true, program: { path: checked.real, leadingArgs, pathKind: place.kind, format: checked.format, version } }
  }
  const worst = refusals.sort((a, b) => FURTHEST.indexOf(a.code) - FURTHEST.indexOf(b.code))[0]
  return worst === undefined ? { ok: false, code: 'not-found', words: REFUSAL_WORDS['not-found'] } : { ok: false, ...worst }
}
