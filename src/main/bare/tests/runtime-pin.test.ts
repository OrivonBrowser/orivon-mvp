import { createHash } from 'node:crypto'
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { checkRuntime, runtimePath, statusOf } from '../runtime-pin.js'
import type { BareRuntimePin, BareRuntimeWhere } from '../runtime-pin.js'

const PROGRAM = Buffer.from('a pretend bare program')
const sha = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')
const PIN: BareRuntimePin = {
  version: '1.40.2',
  targets: [
    { platform: 'linux', arch: 'x64', file: 'package/prebuilds/linux-x64/bare', bytes: PROGRAM.length, sha256: sha(PROGRAM) },
    { platform: 'win32', arch: 'x64', file: 'package/prebuilds/win32-x64/bare.exe', bytes: PROGRAM.length, sha256: sha(PROGRAM) }
  ]
}

let root: string
let where: BareRuntimeWhere
const sourceFile = (folder: string, name: string): string => join(root, 'resources', 'bare-runtime', folder, name)

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'bare-runtime-'))
  where = { platform: 'linux', arch: 'x64', storeInstall: false, packaged: false, resourcesPath: join(root, 'package-resources'), sourceRoot: root }
  await mkdir(join(root, 'resources', 'bare-runtime', 'linux-x64'), { recursive: true })
  await writeFile(sourceFile('linux-x64', 'bare'), PROGRAM, { mode: 0o755 })
  await chmod(sourceFile('linux-x64', 'bare'), 0o755)
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

describe('runtimePath', () => {
  it('is the same folder and file name in a checkout\'s resources and a package\'s, where only this system\'s folder is shipped', () => {
    expect(runtimePath(where, PIN.targets[0]!)).toBe(join(root, 'resources', 'bare-runtime', 'linux-x64', 'bare'))
    expect(runtimePath({ ...where, packaged: true }, PIN.targets[0]!)).toBe(join(root, 'package-resources', 'bare-runtime', 'linux-x64', 'bare'))
    expect(runtimePath({ ...where, platform: 'win32', packaged: true }, PIN.targets[1]!)).toBe(join(root, 'package-resources', 'bare-runtime', 'win32-x64', 'bare.exe'))
  })
})

describe('checkRuntime', () => {
  it('answers the file\'s path and the runtime\'s version when the file is the pinned one', async () => {
    const checked = await checkRuntime(PIN, where)
    expect(checked.result).toEqual({ ok: true, path: sourceFile('linux-x64', 'bare'), version: '1.40.2' })
    expect(checked.target).toBe('linux-x64')
  })

  it('reads the package\'s resources when packaged', async () => {
    await mkdir(join(root, 'package-resources', 'bare-runtime', 'linux-x64'), { recursive: true })
    await writeFile(join(root, 'package-resources', 'bare-runtime', 'linux-x64', 'bare'), PROGRAM, { mode: 0o755 })
    const checked = await checkRuntime(PIN, { ...where, packaged: true })
    expect(checked.result).toEqual({ ok: true, path: join(root, 'package-resources', 'bare-runtime', 'linux-x64', 'bare'), version: '1.40.2' })
  })

  it('checks the file again on every call, so one altered since the last start is refused', async () => {
    expect((await checkRuntime(PIN, where)).result.ok).toBe(true)
    await writeFile(sourceFile('linux-x64', 'bare'), Buffer.from('a pretend BARE program'))
    expect((await checkRuntime(PIN, where)).result).toEqual({ ok: false, reason: 'mismatch', detail: expect.stringContaining('is not the file this build pins') as string })
  })

  it('refuses a file of another size, naming both sizes', async () => {
    await writeFile(sourceFile('linux-x64', 'bare'), Buffer.concat([PROGRAM, Buffer.from('!')]))
    expect((await checkRuntime(PIN, where)).result).toEqual({ ok: false, reason: 'mismatch', detail: expect.stringContaining(`is ${PROGRAM.length + 1} bytes; this build pins ${PROGRAM.length}`) as string })
  })

  it('refuses a link, even to the pinned file, since the file it names could change', async () => {
    await rm(sourceFile('linux-x64', 'bare'))
    await writeFile(join(root, 'elsewhere'), PROGRAM, { mode: 0o755 })
    await symlink(join(root, 'elsewhere'), sourceFile('linux-x64', 'bare'))
    expect((await checkRuntime(PIN, where)).result).toEqual({ ok: false, reason: 'mismatch', detail: expect.stringContaining('is not a regular file') as string })
  })

  it.skipIf(process.platform === 'win32')('refuses the pinned file when it cannot be executed', async () => {
    await chmod(sourceFile('linux-x64', 'bare'), 0o644)
    expect((await checkRuntime(PIN, where)).result).toEqual({ ok: false, reason: 'mismatch', detail: expect.stringContaining('is not executable') as string })
  })

  it('asks no execute bit of a Windows program, which has none', async () => {
    await mkdir(join(root, 'resources', 'bare-runtime', 'win32-x64'), { recursive: true })
    await writeFile(sourceFile('win32-x64', 'bare.exe'), PROGRAM, { mode: 0o644 })
    expect((await checkRuntime(PIN, { ...where, platform: 'win32' })).result).toMatchObject({ ok: true })
  })

  it('says a missing file is missing, and what makes it: the fetch step from source, the build of a package', async () => {
    await rm(sourceFile('linux-x64', 'bare'))
    expect((await checkRuntime(PIN, where)).result).toEqual({ ok: false, reason: 'missing', detail: expect.stringContaining('node scripts/build/fetch-bare-runtime.mjs') as string })
    expect((await checkRuntime(PIN, { ...where, packaged: true })).result).toEqual({ ok: false, reason: 'missing', detail: expect.stringContaining('made without the Bare runtime') as string })
  })

  it('refuses a system with no pinned program, before it looks at any file', async () => {
    const checked = await checkRuntime(PIN, { ...where, platform: 'freebsd' })
    expect(checked).toEqual({ target: 'freebsd-x64', path: null, result: { ok: false, reason: 'unsupported-platform', detail: 'no Bare runtime is pinned for freebsd-x64' } })
  })

  it('refuses a Microsoft Store package without looking at the file', async () => {
    const checked = await checkRuntime(PIN, { ...where, platform: 'win32', storeInstall: true })
    expect(checked.result).toEqual({ ok: false, reason: 'store-install', detail: expect.stringContaining('Microsoft Store package') as string })
    expect(checked.path).toBe(join(root, 'resources', 'bare-runtime', 'win32-x64', 'bare.exe'))
  })
})

describe('checkRuntime in a macOS package, whose program signing rewrote', () => {
  const SIGNED = Buffer.from('a pretend bare program, and its signature')
  let mac: BareRuntimeWhere
  let folder: string
  const pin: BareRuntimePin = { version: '1.40.2', targets: [{ platform: 'darwin', arch: 'arm64', file: 'package/prebuilds/darwin-arm64/bare', bytes: PROGRAM.length, sha256: sha(PROGRAM) }] }
  const record = async (text: string): Promise<void> => { await writeFile(join(folder, 'signed.json'), text) }

  beforeEach(async () => {
    mac = { ...where, platform: 'darwin', arch: 'arm64', packaged: true }
    folder = join(root, 'package-resources', 'bare-runtime', 'darwin-arm64')
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, 'bare'), SIGNED, { mode: 0o755 })
  })

  it('takes the size and hash the build recorded beside it', async () => {
    await record(JSON.stringify({ bytes: SIGNED.length, sha256: sha(SIGNED) }))
    expect((await checkRuntime(pin, mac)).result).toMatchObject({ ok: true })
  })

  it('refuses a program that differs from the record', async () => {
    await record(JSON.stringify({ bytes: PROGRAM.length, sha256: sha(PROGRAM) }))
    expect((await checkRuntime(pin, mac)).result).toEqual({ ok: false, reason: 'mismatch', detail: expect.stringContaining('this build signed') as string })
  })

  it.each([['no record', undefined], ['a record that is not JSON', '{'], ['a record with no hash', '{"bytes":3}'], ['null', 'null']])('refuses a package with %s, even for the npm file, and names signed.json', async (_name, text) => {
    await writeFile(join(folder, 'bare'), PROGRAM, { mode: 0o755 })
    if (text !== undefined) await record(text)
    expect((await checkRuntime(pin, mac)).result).toEqual({ ok: false, reason: 'mismatch', detail: expect.stringContaining('signed.json') as string })
  })

  it('checks the npm pin in a run from source', async () => {
    await mkdir(join(root, 'resources', 'bare-runtime', 'darwin-arm64'), { recursive: true })
    await writeFile(sourceFile('darwin-arm64', 'bare'), PROGRAM, { mode: 0o755 })
    expect((await checkRuntime(pin, { ...mac, packaged: false })).result).toMatchObject({ ok: true })
  })
})

describe('statusOf', () => {
  const now = async (at: BareRuntimeWhere = where): ReturnType<typeof checkRuntime> => await checkRuntime(PIN, at, 'size')

  it('shows a runtime the last start checked whole as ready, with its path and no detail', async () => {
    const lastStart = (await checkRuntime(PIN, where)).result
    expect(statusOf(PIN, await now(), lastStart)).toEqual({ version: '1.40.2', target: 'linux-x64', path: sourceFile('linux-x64', 'bare'), state: 'ready', detail: null })
  })

  it('says a file no start has checked is present, never ready', async () => {
    expect(statusOf(PIN, await now(), undefined)).toMatchObject({ version: '1.40.2', state: 'present', detail: 'only its size is checked until a worker starts' })
    expect(statusOf(PIN, await now(), { ok: false, reason: 'missing', detail: 'it was not there' })).toMatchObject({ state: 'present' })
  })

  it('shows the mismatch the last start found, which a look at the size cannot see', async () => {
    await writeFile(sourceFile('linux-x64', 'bare'), Buffer.from('a pretend BARE program'))
    const lastStart = (await checkRuntime(PIN, where)).result
    expect((await now()).result.ok).toBe(true)
    expect(statusOf(PIN, await now(), lastStart)).toMatchObject({ state: 'mismatch', detail: expect.stringContaining('is not the file this build pins') as string })
  })

  it('shows a file that changed size since the last start, whatever that start found', async () => {
    const lastStart = (await checkRuntime(PIN, where)).result
    await writeFile(sourceFile('linux-x64', 'bare'), Buffer.concat([PROGRAM, Buffer.from('!')]))
    expect(statusOf(PIN, await now(), lastStart)).toMatchObject({ state: 'mismatch', detail: expect.stringContaining('this build pins') as string })
  })

  it('shows why a runtime is not ready, with the pinned version unless the system has none', async () => {
    await rm(sourceFile('linux-x64', 'bare'))
    expect(statusOf(PIN, await now(), undefined)).toMatchObject({ version: '1.40.2', state: 'missing', detail: expect.stringContaining('is missing') as string })
    expect(statusOf(PIN, await now({ ...where, arch: 'ia32' }), undefined)).toEqual({ version: null, target: 'linux-ia32', path: null, state: 'unsupported-platform', detail: 'no Bare runtime is pinned for linux-ia32' })
    expect(statusOf(PIN, await now({ ...where, platform: 'win32', storeInstall: true }), undefined)).toMatchObject({ version: '1.40.2', state: 'store-install' })
  })
})
