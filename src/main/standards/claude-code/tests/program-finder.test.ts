import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MIN_CLAUDE_CODE_VERSION } from '../limits.js'
import { REFUSAL_WORDS, candidatesFor, changeableByOthers, compareVersions, findProgram, versionOf } from '../program-finder.js'
import type { RunProgram } from '../run-program.js'
import { ELF_EXECUTABLE, PE_EXECUTABLE, SCRIPT_SHIM } from './header-vectors.js'

let dir: string

beforeEach(() => { dir = realpathSync(mkdtempSync(join(tmpdir(), 'orivon-finder-'))) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

const padded = (head: Uint8Array): Buffer => Buffer.concat([head, Buffer.alloc(4096)])

function put (path: string, content: Uint8Array | Buffer, mode = 0o755): string {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, content)
  chmodSync(path, mode)
  return path
}

const printing = (output: string): RunProgram & { calls: Array<{ file: string, args: readonly string[], env: Readonly<Record<string, string>> }> } => {
  const calls: Array<{ file: string, args: readonly string[], env: Readonly<Record<string, string>> }> = []
  const run = (async (file, args, options) => {
    calls.push({ file, args, env: options.env })
    return { ok: true, code: 0, stdout: output, timedOut: false }
  }) as RunProgram & { calls: typeof calls }
  return Object.assign(run, { calls })
}

/** Root as this test run sees it: the owner of `/`, which a user namespace shows as an unmapped id instead of 0. */
const ROOT_IDS = [0, statSync('/').uid]

const common = (run: RunProgram, env: NodeJS.ProcessEnv = {}): Parameters<typeof findProgram>[0] => ({ platform: 'linux', env, home: dir, run, rootUids: ROOT_IDS })

describe('findProgram', () => {
  it('finds the installer\'s program through its link, and reports the file the link leads to', async () => {
    const target = put(join(dir, '.local', 'share', 'claude', 'versions', '2.1.296'), padded(ELF_EXECUTABLE))
    mkdirSync(join(dir, '.local', 'bin'), { recursive: true })
    symlinkSync(target, join(dir, '.local', 'bin', 'claude'))
    const found = await findProgram(common(printing('2.1.296 (Claude Code)\n')))
    expect(found).toMatchObject({ ok: true, program: { path: target, pathKind: 'home-install', format: 'elf', version: '2.1.296', leadingArgs: [] } })
  })

  it('refuses a script in the program\'s place with words that say so and name no folder', async () => {
    put(join(dir, '.local', 'bin', 'claude'), padded(SCRIPT_SHIM))
    const found = await findProgram(common(printing('2.1.296 (Claude Code)')))
    expect(found).toEqual({ ok: false, code: 'not-native', words: REFUSAL_WORDS['not-native'] })
    expect(REFUSAL_WORDS['not-native']).not.toContain(dir)
  })

  it('goes on past a script to a native program elsewhere on the search path', async () => {
    put(join(dir, '.local', 'bin', 'claude'), padded(SCRIPT_SHIM))
    const real = put(join(dir, 'tools', 'claude'), padded(ELF_EXECUTABLE))
    const found = await findProgram(common(printing('2.1.300 (Claude Code)'), { PATH: `${join(dir, 'tools')}:relative/bin` }))
    expect(found).toMatchObject({ ok: true, program: { path: real, pathKind: 'on-path', version: '2.1.300' } })
  })

  it('says not-found when no place holds a file', async () => {
    expect(await findProgram(common(printing('')))).toEqual({ ok: false, code: 'not-found', words: REFUSAL_WORDS['not-found'] })
  })

  it('refuses a version below the floor, accepts the floor and anything above, and says both versions', async () => {
    put(join(dir, '.local', 'bin', 'claude'), padded(ELF_EXECUTABLE))
    const [major, minor, patch] = MIN_CLAUDE_CODE_VERSION.split('.').map(Number) as [number, number, number]
    const older = await findProgram(common(printing(`${major}.${minor}.${patch - 1} (Claude Code)`)))
    expect(older).toMatchObject({ ok: false, code: 'too-old' })
    expect((older as { words: string }).words).toContain(`${major}.${minor}.${patch - 1}`)
    expect((older as { words: string }).words).toContain(MIN_CLAUDE_CODE_VERSION)
    for (const accepted of [MIN_CLAUDE_CODE_VERSION, `${major}.${minor}.${patch + 1}`, `${major}.${minor + 1}.0`, `${major + 1}.0.0`]) {
      expect(await findProgram(common(printing(`${accepted} (Claude Code)`)))).toMatchObject({ ok: true, program: { version: accepted } })
    }
  })

  it('refuses a program whose version it cannot read, or that is not Claude Code', async () => {
    put(join(dir, '.local', 'bin', 'claude'), padded(ELF_EXECUTABLE))
    for (const output of ['', 'v20.1.0', '2.1.296', 'something 2.1.296 (Claude Code) else', '2.1.296 (Another Program)']) {
      expect(await findProgram(common(printing(output)))).toEqual({ ok: false, code: 'unreadable-version', words: REFUSAL_WORDS['unreadable-version'] })
    }
    const failing: RunProgram = async () => ({ ok: false, code: 1, stdout: '2.1.296 (Claude Code)', timedOut: false })
    expect(await findProgram(common(failing))).toMatchObject({ ok: false, code: 'unreadable-version' })
  })

  it('refuses a program that others can write to, and one that cannot be started', async () => {
    const place = join(dir, '.local', 'bin', 'claude')
    put(place, padded(ELF_EXECUTABLE), 0o777)
    expect(await findProgram(common(printing('2.1.296 (Claude Code)')))).toMatchObject({ ok: false, code: 'writable-by-others' })
    chmodSync(place, 0o644)
    expect(await findProgram(common(printing('2.1.296 (Claude Code)')))).toMatchObject({ ok: false, code: 'not-runnable' })
  })

  it('asks the program for its version once, by the file it leads to, with the allowed environment and nothing else', async () => {
    const target = put(join(dir, 'versions', '2.1.296'), padded(ELF_EXECUTABLE))
    symlinkSync(target, join(dir, 'a-link'))
    mkdirSync(join(dir, '.local', 'bin'), { recursive: true })
    symlinkSync(target, join(dir, '.local', 'bin', 'claude'))
    const run = printing('2.1.296 (Claude Code)')
    await findProgram({ ...common(run, { PATH: dir, HOME: dir, ANTHROPIC_API_KEY: 'sk-ant-secret', CLAUDE_CODE_OAUTH_TOKEN: 'token' }), candidates: [
      { path: join(dir, '.local', 'bin', 'claude'), kind: 'home-install' },
      { path: join(dir, 'a-link'), kind: 'on-path' }
    ] })
    expect(run.calls).toHaveLength(1)
    expect(run.calls[0]).toMatchObject({ file: target, args: ['--version'], env: { PATH: dir, HOME: dir } })
    expect(Object.keys(run.calls[0]?.env ?? {})).not.toContain('ANTHROPIC_API_KEY')
  })

  it('prefers the installer\'s program to one found later, and reports the refusal of the place that got furthest', async () => {
    put(join(dir, '.local', 'bin', 'claude'), padded(ELF_EXECUTABLE))
    const other = put(join(dir, 'tools', 'claude'), padded(ELF_EXECUTABLE))
    const found = await findProgram(common(printing('2.1.296 (Claude Code)'), { PATH: join(dir, 'tools') }))
    expect(found).toMatchObject({ ok: true, program: { pathKind: 'home-install' } })
    expect((found as { program: { path: string } }).program.path).not.toBe(other)
    rmSync(join(dir, '.local'), { recursive: true })
    put(join(dir, '.local', 'bin', 'claude'), padded(SCRIPT_SHIM))
    chmodSync(other, 0o644)
    expect(await findProgram(common(printing('2.1.296 (Claude Code)'), { PATH: join(dir, 'tools') }))).toMatchObject({ code: 'not-runnable' })
  })

  it('runs a test fixture\'s leading arguments before its own, and still judges the file', async () => {
    const node = put(join(dir, 'runtime', 'node'), padded(ELF_EXECUTABLE))
    const run = printing('2.1.296 (Claude Code)')
    const found = await findProgram({ ...common(run), candidates: [{ path: node, kind: 'test-program', leadingArgs: ['fixture.mjs'] }] })
    expect(found).toMatchObject({ ok: true, program: { pathKind: 'test-program', leadingArgs: ['fixture.mjs'] } })
    expect(run.calls[0]?.args).toEqual(['fixture.mjs', '--version'])
    const script = put(join(dir, 'runtime', 'shim'), padded(SCRIPT_SHIM))
    expect(await findProgram({ ...common(run), candidates: [{ path: script, kind: 'test-program' }] })).toMatchObject({ ok: false, code: 'not-native' })
  })

  it('judges a Windows program by its PE headers, and refuses a Linux one there', async () => {
    const exe = put(join(dir, '.local', 'bin', 'claude.exe'), padded(PE_EXECUTABLE))
    const windows = { platform: 'win32' as const, env: { USERPROFILE: dir }, home: dir, candidates: [{ path: exe, kind: 'home-install' as const }] }
    expect(await findProgram({ ...windows, run: printing('2.1.296 (Claude Code)') })).toMatchObject({ ok: true, program: { format: 'pe' } })
    const imposter = put(join(dir, 'imposter.exe'), padded(ELF_EXECUTABLE))
    expect(await findProgram({ ...windows, candidates: [{ path: imposter, kind: 'on-path' }], run: printing('2.1.296 (Claude Code)') })).toMatchObject({ ok: false, code: 'not-native' })
    const cmd = put(join(dir, 'claude.cmd'), padded(Buffer.from('@echo off\r\nnode cli.js\r\n')))
    expect(await findProgram({ ...windows, candidates: [{ path: cmd, kind: 'on-path' }], run: printing('2.1.296 (Claude Code)') })).toMatchObject({ ok: false, code: 'not-native' })
  })
})

describe('candidatesFor', () => {
  it('lists the installer\'s place, a package manager\'s and each absolute folder of the search path, per system', () => {
    expect(candidatesFor('linux', { PATH: '/usr/bin:relative:/opt/x' }, '/home/p')).toEqual([
      { path: '/home/p/.local/bin/claude', kind: 'home-install' },
      { path: '/opt/homebrew/bin/claude', kind: 'package-manager' },
      { path: '/usr/local/bin/claude', kind: 'package-manager' },
      { path: '/usr/bin/claude', kind: 'on-path' },
      { path: '/opt/x/claude', kind: 'on-path' }
    ])
    expect(candidatesFor('darwin', {}, '/Users/p').map((place) => place.path)).toEqual(['/Users/p/.local/bin/claude', '/opt/homebrew/bin/claude', '/usr/local/bin/claude'])
    expect(candidatesFor('win32', { USERPROFILE: 'C:\\Users\\p', LOCALAPPDATA: 'C:\\Users\\p\\AppData\\Local', Path: 'C:\\Windows;C:\\Tools' }, 'C:\\Users\\p')).toEqual([
      { path: 'C:\\Users\\p\\.local\\bin\\claude.exe', kind: 'home-install' },
      { path: 'C:\\Users\\p\\AppData\\Local\\Microsoft\\WinGet\\Links\\claude.exe', kind: 'package-manager' },
      { path: 'C:\\Windows\\claude.exe', kind: 'on-path' },
      { path: 'C:\\Tools\\claude.exe', kind: 'on-path' }
    ])
  })
})

describe('versions', () => {
  it('reads the version only from the program\'s own line', () => {
    expect(versionOf('2.1.296 (Claude Code)\n')).toBe('2.1.296')
    expect(versionOf('2.1 (Claude Code)')).toBeUndefined()
    expect(compareVersions('2.1.296', '2.1.296')).toBe(0)
    expect(compareVersions('2.1.9', '2.1.296')).toBeLessThan(0)
    expect(compareVersions('2.10.0', '2.9.999')).toBeGreaterThan(0)
  })
})

describe('changeableByOthers', () => {
  const ME = 1000
  const OWNERS = [ME, 0]
  const file = (uid: number, mode: number): { uid: number, mode: number } => ({ uid, mode })
  const GOOD_FOLDERS = [file(ME, 0o755), file(0, 0o755), file(0, 0o755)]

  it('passes a program of the person or of root that no one else can write, in folders that are theirs or root\'s', () => {
    expect(changeableByOthers(file(ME, 0o755), GOOD_FOLDERS, OWNERS)).toBeUndefined()
    expect(changeableByOthers(file(0, 0o755), GOOD_FOLDERS, OWNERS)).toBeUndefined()
    expect(changeableByOthers(file(ME, 0o500), [], OWNERS)).toBeUndefined()
  })

  it('passes the folders a package manager shares with the administrators: group-writable, the person\'s or root\'s', () => {
    expect(changeableByOthers(file(ME, 0o755), [file(ME, 0o775), file(ME, 0o775), file(0, 0o775), file(0, 0o755)], OWNERS)).toBeUndefined()
  })

  it('passes a folder anyone can write when it is sticky, since a user there cannot replace what another user owns', () => {
    expect(changeableByOthers(file(ME, 0o755), [file(ME, 0o700), file(0, 0o1777)], OWNERS)).toBeUndefined()
  })

  it('refuses a program, or a folder above it, that belongs to another user', () => {
    expect(changeableByOthers(file(ME + 1, 0o755), GOOD_FOLDERS, OWNERS)).toBe('not-yours')
    expect(changeableByOthers(file(ME, 0o755), [file(ME, 0o755), file(ME + 1, 0o755)], OWNERS)).toBe('not-yours')
    expect(changeableByOthers(file(ME + 1, 0o777), [], OWNERS), 'whose it is is said before who else can write it').toBe('not-yours')
  })

  it('refuses a program that its group or anyone can write', () => {
    for (const mode of [0o775, 0o664, 0o757, 0o666, 0o777, 0o722]) expect(changeableByOthers(file(ME, mode), GOOD_FOLDERS, OWNERS), mode.toString(8)).toBe('writable-by-others')
  })

  it('refuses a folder above it that anyone can write and that is not sticky', () => {
    expect(changeableByOthers(file(ME, 0o755), [file(ME, 0o777)], OWNERS)).toBe('writable-by-others')
    expect(changeableByOthers(file(ME, 0o755), [file(ME, 0o755), file(0, 0o757)], OWNERS)).toBe('writable-by-others')
  })
})

describe.skipIf(process.platform === 'win32')('findProgram: whose program it is', () => {
  const place = (): string => join(dir, '.local', 'bin', 'claude')
  const asked = (): ReturnType<typeof printing> => printing('2.1.296 (Claude Code)')

  it.skipIf(process.getuid?.() === 0)('does not run a program that belongs to another user, and says so in words that name no folder', async () => {
    put(place(), padded(ELF_EXECUTABLE))
    const run = asked()
    const found = await findProgram({ ...common(run), uid: (process.getuid?.() ?? 1) + 1 })
    expect(found).toEqual({ ok: false, code: 'not-yours', words: REFUSAL_WORDS['not-yours'] })
    expect(REFUSAL_WORDS['not-yours']).not.toContain(dir)
    expect(run.calls, 'it was not even asked its version').toEqual([])
  })

  it('does not run a program that its group can write, though it is the person\'s', async () => {
    put(place(), padded(ELF_EXECUTABLE), 0o775)
    const run = asked()
    expect(await findProgram(common(run))).toMatchObject({ ok: false, code: 'writable-by-others' })
    chmodSync(place(), 0o720)
    expect(await findProgram(common(run))).toMatchObject({ ok: false, code: 'writable-by-others' })
    expect(run.calls).toEqual([])
  })

  it('does not run a program in a folder anyone can write, and runs it when the folder is sticky', async () => {
    put(place(), padded(ELF_EXECUTABLE))
    const run = asked()
    chmodSync(join(dir, '.local', 'bin'), 0o777)
    expect(await findProgram(common(run))).toMatchObject({ ok: false, code: 'writable-by-others' })
    expect(run.calls).toEqual([])
    chmodSync(join(dir, '.local', 'bin'), 0o1777)
    expect(await findProgram(common(run))).toMatchObject({ ok: true })
  })

  it('runs a program installed as Homebrew does: the person\'s, behind a link, in folders the administrators\' group can write', async () => {
    const target = put(join(dir, 'opt', 'homebrew', 'Caskroom', 'claude-code', '2.1.296', 'claude'), padded(ELF_EXECUTABLE), 0o755)
    for (const folder of ['opt', 'opt/homebrew', 'opt/homebrew/bin', 'opt/homebrew/Caskroom', 'opt/homebrew/Caskroom/claude-code', 'opt/homebrew/Caskroom/claude-code/2.1.296']) {
      mkdirSync(join(dir, folder), { recursive: true })
      chmodSync(join(dir, folder), 0o775)
    }
    symlinkSync(target, join(dir, 'opt', 'homebrew', 'bin', 'claude'))
    const found = await findProgram({ ...common(asked()), candidates: [{ path: join(dir, 'opt', 'homebrew', 'bin', 'claude'), kind: 'package-manager' }] })
    expect(found).toMatchObject({ ok: true, program: { path: target, pathKind: 'package-manager' } })
  })

  it('judges the folders of the file a link leads to, not those of the link', async () => {
    const target = put(join(dir, 'real', 'claude'), padded(ELF_EXECUTABLE))
    mkdirSync(join(dir, '.local', 'bin'), { recursive: true })
    symlinkSync(target, place())
    chmodSync(join(dir, 'real'), 0o777)
    expect(await findProgram(common(asked()))).toMatchObject({ ok: false, code: 'writable-by-others' })
  })

  it('makes no such check of a Windows program, whose owner and access list Node does not report', async () => {
    const exe = put(join(dir, 'tools', 'claude.exe'), padded(PE_EXECUTABLE), 0o777)
    chmodSync(join(dir, 'tools'), 0o777)
    const found = await findProgram({ platform: 'win32', env: {}, home: dir, run: asked(), candidates: [{ path: exe, kind: 'on-path' }], uid: (process.getuid?.() ?? 1) + 1 })
    expect(found).toMatchObject({ ok: true, program: { format: 'pe' } })
  })

  it.skipIf(process.getuid?.() === 0)('skips whose it is for a test fixture\'s candidate and not what others can write', async () => {
    const run = asked()
    const node = put(join(dir, 'runtime', 'node'), padded(ELF_EXECUTABLE))
    const foreign = (process.getuid?.() ?? 1) + 1
    const judged = { path: node, kind: 'test-program' as const, leadingArgs: ['fixture.mjs'] }
    const candidate = { ...judged, ownersUnchecked: true as const }
    chmodSync(join(dir, 'runtime'), 0o777)
    expect(await findProgram({ ...common(run), candidates: [candidate], uid: foreign })).toMatchObject({ ok: true, program: { pathKind: 'test-program' } })
    expect(await findProgram({ ...common(run), candidates: [judged], uid: foreign })).toMatchObject({ ok: false, code: 'not-yours' })
    chmodSync(node, 0o775)
    expect(await findProgram({ ...common(run), candidates: [candidate], uid: foreign })).toMatchObject({ ok: false, code: 'writable-by-others' })
  })
})
