// The Bare runtime Orivon starts Pear desktop apps' workers with: which file the pin names for this system, where it
// is, and whether it is that file. The pin is resources/bare-runtime/bare-runtime.json; this module takes it, and
// where it runs, as arguments, so a unit test touches nothing of the machine (runtime-binary.ts binds them).
//
// A macOS package is the one place the file is not the npm one: signing rewrites it, so the build records its size and
// hash beside it in `signed.json` (scripts/build/mac-sign.mjs), which the app's own signature seals.
//
// The check and the start are two steps: an operating system's `exec` reads the file again, so a file replaced between
// them runs. The folder is one only Orivon's installer writes, which is what keeps that window closed in practice.

import { createHash } from 'node:crypto'
import { constants, createReadStream } from 'node:fs'
import { access, lstat, readFile } from 'node:fs/promises'
import { dirname, join, posix } from 'node:path'

/** One pinned program: the system it is for, its name inside the npm tarball, and its size and SHA-256. */
export interface BareRuntimeTarget {
  readonly platform: string
  readonly arch: string
  readonly file: string
  readonly bytes: number
  readonly sha256: string
}

/** The parts of the pin file this module reads. */
export interface BareRuntimePin {
  /** The runtime's own version, which `orivon.bare.versions` reports. */
  readonly version: string
  readonly targets: readonly BareRuntimeTarget[]
}

export type BareRuntime =
  | { readonly ok: true, readonly path: string, readonly version: string }
  | { readonly ok: false, readonly reason: 'unsupported-platform' | 'missing' | 'mismatch' | 'store-install', readonly detail: string }

/** Where the runtime runs and where its files are. */
export interface BareRuntimeWhere {
  readonly platform: string
  readonly arch: string
  /** True inside a Microsoft Store package, which starts only the programs its manifest names. */
  readonly storeInstall: boolean
  readonly packaged: boolean
  /** `process.resourcesPath` of a package. */
  readonly resourcesPath: string
  /** The checkout, for a run from source. */
  readonly sourceRoot: string
}

/** What `orivon://report` shows of the runtime. */
export interface BareRuntimeStatus {
  /** The pinned runtime's version; null where this system has no pinned runtime. */
  readonly version: string | null
  /** `<platform>-<arch>`, the folder the pinned file is kept in. */
  readonly target: string
  /** Where the file is looked for; null where this system has none pinned. */
  readonly path: string | null
  /** `ready` once a start has checked it whole; `present` while none has, and only its size is known to be right. */
  readonly state: 'ready' | 'present' | 'unsupported-platform' | 'missing' | 'mismatch' | 'store-install'
  /** Why the runtime is not `ready`; null when it is. */
  readonly detail: string | null
}

const targetOf = (pin: BareRuntimePin, where: Pick<BareRuntimeWhere, 'platform' | 'arch'>): BareRuntimeTarget | undefined =>
  pin.targets.find((target) => target.platform === where.platform && target.arch === where.arch)

/** The same relative path in a checkout's `resources/` and in a package's resources folder, where only this system's folder is shipped. */
export function runtimePath (where: BareRuntimeWhere, target: BareRuntimeTarget): string {
  const base = where.packaged ? where.resourcesPath : join(where.sourceRoot, 'resources')
  return join(base, 'bare-runtime', `${target.platform}-${target.arch}`, posix.basename(target.file))
}

async function sha256Of (path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

type Expected = Pick<BareRuntimeTarget, 'bytes' | 'sha256'>

/** The record a macOS build leaves beside the signed program, or why there is none to use. */
async function signedRecord (program: string): Promise<Expected | string> {
  const path = join(dirname(program), 'signed.json')
  try {
    const record = JSON.parse(await readFile(path, 'utf8')) as Partial<Expected> | null
    if (typeof record?.bytes === 'number' && typeof record.sha256 === 'string') return { bytes: record.bytes, sha256: record.sha256 }
    return `${path} does not give the size and sha256 of the signed program`
  } catch (error) {
    return `${path}, which this build writes when it signs the program, cannot be read: ${messageOf(error)}`
  }
}

/** How far a check goes: `whole` reads and hashes the file, near 50 MB of it; `size` reads none of it. */
export type RuntimeCheckDepth = 'whole' | 'size'

/** The refusal for a file that is there and is not the pinned one, or is not one Orivon can start. */
async function refusalFor (path: string, target: BareRuntimeTarget, { platform, packaged }: BareRuntimeWhere, depth: RuntimeCheckDepth): Promise<string | null> {
  const found = await lstat(path)
  if (!found.isFile()) return `${path} is not a regular file`
  const expected = platform === 'darwin' && packaged ? await signedRecord(path) : target
  if (typeof expected === 'string') return expected
  const pins = expected === target ? 'this build pins' : 'this build signed'
  if (found.size !== expected.bytes) return `${path} is ${found.size} bytes; ${pins} ${expected.bytes}`
  if (depth === 'whole') {
    const actual = await sha256Of(path)
    if (actual !== expected.sha256) return `${path} is not the file ${pins} (its sha256 is ${actual}, not ${expected.sha256})`
  }
  if (platform !== 'win32') {
    try {
      await access(path, constants.X_OK)
    } catch {
      return `${path} is the pinned file but is not executable`
    }
  }
  return null
}

/** What `resolveBareRuntime` answers, with the target and the path it looked at. Only a `whole` check may be followed by a start. */
export async function checkRuntime (pin: BareRuntimePin, where: BareRuntimeWhere, depth: RuntimeCheckDepth = 'whole'): Promise<{ readonly target: string, readonly path: string | null, readonly result: BareRuntime }> {
  const name = `${where.platform}-${where.arch}`
  const target = targetOf(pin, where)
  if (target === undefined) return { target: name, path: null, result: { ok: false, reason: 'unsupported-platform', detail: `no Bare runtime is pinned for ${name}` } }
  const path = runtimePath(where, target)
  if (where.storeInstall) {
    return { target: name, path, result: { ok: false, reason: 'store-install', detail: 'Orivon runs as a Microsoft Store package, which starts only the programs its manifest names, and the Bare runtime is not one of them' } }
  }
  try {
    const refused = await refusalFor(path, target, where, depth)
    if (refused !== null) return { target: name, path, result: { ok: false, reason: 'mismatch', detail: refused } }
  } catch (error) {
    const absent = (error as NodeJS.ErrnoException).code === 'ENOENT'
    const how = where.packaged ? 'this build of Orivon was made without the Bare runtime' : 'run node scripts/build/fetch-bare-runtime.mjs to fetch it'
    return { target: name, path, result: { ok: false, reason: 'missing', detail: absent ? `${path} is missing; ${how}` : `${path} could not be read: ${messageOf(error)}` } }
  }
  return { target: name, path, result: { ok: true, path, version: pin.version } }
}

/** The runtime's state as the report shows it: what a `size` check finds now, then what the last start's `whole` check found (undefined before the first start). */
export function statusOf (pin: BareRuntimePin, checked: Awaited<ReturnType<typeof checkRuntime>>, lastStart: BareRuntime | undefined): BareRuntimeStatus {
  // A file that was missing at the last start and is there now has been checked by no start.
  const whole = lastStart?.ok === false && lastStart.reason !== 'mismatch' ? undefined : lastStart
  const result = checked.result.ok ? whole ?? checked.result : checked.result
  const pinned = result.ok || result.reason !== 'unsupported-platform'
  return {
    version: pinned ? pin.version : null,
    target: checked.target,
    path: checked.path,
    state: !result.ok ? result.reason : whole === undefined ? 'present' : 'ready',
    detail: !result.ok ? result.detail : whole === undefined ? 'only its size is checked until a worker starts' : null
  }
}
