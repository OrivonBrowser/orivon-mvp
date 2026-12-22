import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { chmod, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TARBALL_VARIABLE, checkIntegrity, defaultTargets, extractFiles, fetchBareRuntime, readPin, targetName, targetsFromArguments } from '../fetch-bare-runtime.mjs'

const digest = (bytes: Buffer, algorithm = 'sha256'): string => createHash(algorithm).update(bytes).digest('hex')
const LINUX = Buffer.from('a pretend linux program')
const WINDOWS = Buffer.from('a pretend windows program, a little longer than the other')
const MAC = Buffer.from('a pretend mac program that is long enough to need a second block in the archive: '.repeat(10))
const ARM = Buffer.from('a pretend linux arm program')

/** One entry of a ustar archive: a header block, then the data padded to whole blocks. */
function entry(name: string, data: Buffer, type = '0', prefix = ''): Buffer {
  const header = Buffer.alloc(512)
  header.write(name, 0, 'utf8')
  header.write('0000644\0', 100)
  header.write('0000000\0', 108)
  header.write('0000000\0', 116)
  header.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124)
  header.write('00000000000\0', 136)
  header.fill(0x20, 148, 156)
  header.write(type, 156)
  header.write('ustar\0', 257)
  header.write('00', 263)
  header.write(prefix, 345)
  header.write(`${[...header].reduce((total, byte) => total + byte, 0).toString(8).padStart(6, '0')}\0 `, 148)
  const padded = Buffer.alloc(Math.ceil(data.length / 512) * 512)
  data.copy(padded)
  return Buffer.concat([header, padded])
}

/** A pax extended header giving the next entry the path `path`. */
function pax(path: string): Buffer {
  const record = ` path=${path}\n`
  const length = String(record.length + String(record.length).length)
  return entry('PaxHeader/entry', Buffer.from(`${length}${record}`), 'x')
}

const tarball = (entries: readonly Buffer[]): Buffer => gzipSync(Buffer.concat([...entries, Buffer.alloc(1024)]))

/** What the registry would serve: other files and a folder around the three targets, one named by a pax header and one with a ustar prefix. */
const FIXTURE = tarball([
  entry('package/', Buffer.alloc(0), '5'),
  entry('package/package.json', Buffer.from('{"name":"bare-sidecar"}')),
  entry('package/prebuilds/linux-x64/bare', LINUX),
  entry('package/prebuilds/darwin-x64/bare', Buffer.from('a symbolic link, not a file'), '2'),
  pax('package/prebuilds/linux-arm64/bare'), entry('PaxHeader-name', ARM),
  entry('package/prebuilds/darwin-arm64/bare', MAC, '0', ''),
  entry('bare.exe', WINDOWS, '0', 'package/prebuilds/win32-x64')
])

const target = (platform: string, arch: string, file: string, bytes: Buffer): Record<string, unknown> => ({ platform, arch, file, bytes: bytes.length, sha256: digest(bytes) })
const TARGETS = [
  target('linux', 'x64', 'package/prebuilds/linux-x64/bare', LINUX),
  target('linux', 'arm64', 'package/prebuilds/linux-arm64/bare', ARM),
  target('darwin', 'arm64', 'package/prebuilds/darwin-arm64/bare', MAC),
  target('win32', 'x64', 'package/prebuilds/win32-x64/bare.exe', WINDOWS)
]
const SOURCE = { package: 'bare-sidecar', version: '1.0.1', tarball: 'https://registry.example/bare-sidecar-1.0.1.tgz', integrity: `sha512-${createHash('sha512').update(FIXTURE).digest('base64')}` }
const pinned = (targets: readonly Record<string, unknown>[] = TARGETS, source = SOURCE): string => JSON.stringify({ name: 'bare', version: '1.40.2', source, targets })
const served = (bytes: Buffer = FIXTURE) => vi.fn(async (_url: string, _init?: object) => ({ ok: true, status: 200, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) as ArrayBuffer }))

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
type Target = { platform: string, arch: string, file: string, bytes: number, sha256: string }
const shipped = readPin(join(root, 'resources')) as { name: string, version: string, source: { integrity: string, tarball: string }, licence: { file: string, bytes: number, sha256: string }, targets: Target[] }

let resources: string
let tarballPath: string
beforeEach(async () => {
  resources = await mkdtemp(join(tmpdir(), 'fetch-bare-runtime-'))
  await mkdir(join(resources, 'bare-runtime'))
  await writeFile(join(resources, 'bare-runtime', 'bare-runtime.json'), pinned())
  tarballPath = join(resources, 'fixture.tgz')
  await writeFile(tarballPath, FIXTURE)
})
afterEach(async () => { await rm(resources, { recursive: true, force: true }) })

const wanted = (...names: readonly string[]): readonly Record<string, unknown>[] => TARGETS.filter((item) => names.includes(targetName(item)))
const kept = (name: string, file = 'bare'): string => join(resources, 'bare-runtime', name, file)

describe('extractFiles', () => {
  it('returns the bytes of the regular files asked for, however the archive names them', async () => {
    const found = await extractFiles(FIXTURE, new Set(TARGETS.map((item) => item.file as string)))
    expect([...found.keys()].sort()).toEqual(TARGETS.map((item) => item.file as string).sort())
    expect(found.get('package/prebuilds/linux-x64/bare')).toEqual(LINUX)
    expect(found.get('package/prebuilds/darwin-arm64/bare')).toEqual(MAC)
    expect(found.get('package/prebuilds/linux-arm64/bare')).toEqual(ARM)
    expect(found.get('package/prebuilds/win32-x64/bare.exe')).toEqual(WINDOWS)
  })

  it('skips what is not asked for, and what is not a regular file', async () => {
    const found = await extractFiles(FIXTURE, new Set(['package/package.json', 'package/prebuilds/darwin-x64/bare', 'package/prebuilds/linux-x64/bare']))
    expect([...found.keys()]).toEqual(['package/package.json', 'package/prebuilds/linux-x64/bare'])
  })

  it('answers nothing for a path the archive lacks, and throws on an archive that ends inside an entry', async () => {
    expect((await extractFiles(FIXTURE, new Set(['package/prebuilds/linux-ia32/bare']))).size).toBe(0)
    const cut = gzipSync(Buffer.concat([entry('package/prebuilds/linux-x64/bare', LINUX)]).subarray(0, 600))
    await expect(extractFiles(cut, new Set(['package/prebuilds/linux-x64/bare']))).rejects.toThrow('ends inside an entry')
  })
})

describe('checkIntegrity', () => {
  it('accepts the tarball its sha512 names and refuses any other, and an algorithm it does not read', () => {
    expect(() => { checkIntegrity(FIXTURE, SOURCE.integrity) }).not.toThrow()
    expect(() => { checkIntegrity(Buffer.concat([FIXTURE, Buffer.from('!')]), SOURCE.integrity) }).toThrow('does not match its pinned integrity')
    expect(() => { checkIntegrity(FIXTURE, `sha1-${digest(FIXTURE, 'sha1')}`) }).toThrow('is not sha512-<base64>')
  })
})

describe('targets', () => {
  it('is this system\'s own architecture, and both on macOS, where one run builds both', () => {
    expect(defaultTargets(shipped, 'linux', 'x64').map(targetName)).toEqual(['linux-x64'])
    expect(defaultTargets(shipped, 'linux', 'arm64').map(targetName)).toEqual(['linux-arm64'])
    expect(defaultTargets(shipped, 'darwin', 'x64').map(targetName)).toEqual(['darwin-arm64', 'darwin-x64'])
    expect(defaultTargets(shipped, 'win32', 'x64').map(targetName)).toEqual(['win32-x64'])
    expect(defaultTargets(shipped, 'linux', 'ia32')).toEqual([])
  })

  it('is each target --target names, and refuses one the pin lacks', () => {
    expect(targetsFromArguments(shipped, ['node', 'script', '--target', 'win32-x64', '--target', 'linux-x64']).map(targetName)).toEqual(['win32-x64', 'linux-x64'])
    expect(() => targetsFromArguments(shipped, ['--target', 'linux-ia32'])).toThrow('linux-ia32 is not pinned')
    expect(targetsFromArguments(shipped, ['node', 'script']).map(targetName)).toEqual(defaultTargets(shipped).map(targetName))
  })
})

describe('fetchBareRuntime', () => {
  it('keeps each target\'s program in a folder named after it, ready to run', async () => {
    expect(await fetchBareRuntime({ resources, targets: wanted('linux-x64', 'win32-x64'), local: tarballPath })).toEqual([])
    expect(await readFile(kept('linux-x64'))).toEqual(LINUX)
    expect(await readFile(kept('win32-x64', 'bare.exe'))).toEqual(WINDOWS)
    if (process.platform !== 'win32') expect(statSync(kept('linux-x64')).mode & 0o777).toBe(0o755)
    expect(existsSync(kept('darwin-arm64'))).toBe(false)
  })

  it('reads nothing when every target is in place, and makes a file that lost its mode executable again', async () => {
    await fetchBareRuntime({ resources, targets: wanted('linux-x64'), local: tarballPath })
    await chmod(kept('linux-x64'), 0o644)
    const fetchImpl = served()
    expect(await fetchBareRuntime({ resources, targets: wanted('linux-x64'), local: join(resources, 'absent.tgz'), fetchImpl })).toEqual([])
    expect(fetchImpl).not.toHaveBeenCalled()
    if (process.platform !== 'win32') expect(statSync(kept('linux-x64')).mode & 0o777).toBe(0o755)
  })

  it('takes the tarball from the registry, naming it for a failure, and gets only the targets that are missing', async () => {
    const fetchImpl = served()
    expect(await fetchBareRuntime({ resources, targets: wanted('linux-arm64'), local: '', fetchImpl })).toEqual([])
    expect(fetchImpl).toHaveBeenCalledWith(SOURCE.tarball, expect.anything())
    expect(await readFile(kept('linux-arm64'))).toEqual(ARM)
    const refused = vi.fn(async (_url: string, _init?: object) => ({ ok: false, status: 503, arrayBuffer: async () => new ArrayBuffer(0) }))
    expect(await fetchBareRuntime({ resources, targets: wanted('darwin-arm64'), local: '', fetchImpl: refused })).toEqual([`could not get bare-sidecar@1.0.1: HTTP 503 from ${SOURCE.tarball}`])
  })

  it('keeps nothing from a tarball that is not the pinned one', async () => {
    await writeFile(join(resources, 'bare-runtime', 'bare-runtime.json'), pinned(TARGETS, { ...SOURCE, integrity: `sha512-${Buffer.alloc(64).toString('base64')}` }))
    const failures = await fetchBareRuntime({ resources, targets: wanted('linux-x64'), local: tarballPath })
    expect(failures).toEqual(['could not get bare-sidecar@1.0.1: the tarball does not match its pinned integrity'])
    expect(existsSync(kept('linux-x64'))).toBe(false)
  })

  it('keeps nothing of a file that is not the one its target pins, and says which', async () => {
    const wrong = [{ ...TARGETS[0], sha256: digest(Buffer.from('another program')) }, ...TARGETS.slice(1)]
    await writeFile(join(resources, 'bare-runtime', 'bare-runtime.json'), pinned(wrong))
    const failures = await fetchBareRuntime({ resources, targets: [...wrong.slice(0, 1), ...wanted('win32-x64')], local: tarballPath })
    expect(failures).toEqual([expect.stringContaining('linux-x64: could not keep bare: it does not match its pinned size and sha256')])
    expect(existsSync(kept('linux-x64'))).toBe(false)
    expect(await readFile(kept('win32-x64', 'bare.exe'))).toEqual(WINDOWS)
  })

  it('names a target whose file the tarball does not hold, and replaces a file that is not the pinned one', async () => {
    const absent = target('linux', 'ia32', 'package/prebuilds/linux-ia32/bare', LINUX)
    expect(await fetchBareRuntime({ resources, targets: [absent], local: tarballPath })).toEqual(['linux-ia32: package/prebuilds/linux-ia32/bare is not in the tarball'])
    await mkdir(join(resources, 'bare-runtime', 'linux-x64'))
    await writeFile(kept('linux-x64'), 'changed')
    expect(await fetchBareRuntime({ resources, targets: wanted('linux-x64'), local: tarballPath })).toEqual([])
    expect(await readFile(kept('linux-x64'))).toEqual(LINUX)
  })

  it('reads the local tarball from the variable named for it', () => {
    expect(TARBALL_VARIABLE).toBe('ORIVON_BARE_RUNTIME_TARBALL')
  })
})

describe('the shipped pin', () => {
  const pin = shipped

  it('names Bare, the npm tarball and a sha512 for it', () => {
    expect(pin.name).toBe('bare')
    expect(pin.version).toMatch(/^\d+\.\d+\.\d+$/)
    expect(pin.source.tarball).toBe('https://registry.npmjs.org/bare-sidecar/-/bare-sidecar-1.0.1.tgz')
    expect(pin.source.integrity).toMatch(/^sha512-[A-Za-z0-9+/]{86}==$/)
  })

  it('holds one entry for each of the six systems, each naming the file the tarball holds and its size and sha256', () => {
    expect(pin.targets.map(targetName).sort()).toEqual(['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64', 'win32-arm64', 'win32-x64'])
    for (const item of pin.targets) {
      expect(item.file).toBe(`package/prebuilds/${item.platform}-${item.arch}/${item.platform === 'win32' ? 'bare.exe' : 'bare'}`)
      expect(item.bytes).toBeGreaterThan(1_000_000)
      expect(item.sha256).toMatch(/^[0-9a-f]{64}$/)
    }
  })

  it('pins the licence text that ships beside the program', () => {
    const text = readFileSync(join(root, 'resources', 'bare-runtime', pin.licence.file))
    expect({ bytes: text.length, sha256: digest(text) }).toEqual({ bytes: pin.licence.bytes, sha256: pin.licence.sha256 })
  })
})
