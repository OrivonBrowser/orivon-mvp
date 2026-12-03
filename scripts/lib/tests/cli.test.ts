import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { commandLine, git, gitShow, mergeBaseOf, trackedFiles } from '../cli.mjs'

describe('git helpers', () => {
  let repo: string
  let first: string

  beforeAll(() => {
    repo = mkdtempSync(join(tmpdir(), 'orivon-cli-git-'))
    git(['init', '-q', '-b', 'main'], { cwd: repo })
    writeFileSync(join(repo, 'a.txt'), 'one\n')
    git(['add', 'a.txt'], { cwd: repo })
    git(['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'one'], { cwd: repo })
    first = git(['rev-parse', 'HEAD'], { cwd: repo }).trim()
  })

  afterAll(() => { rmSync(repo, { recursive: true, force: true }) })

  it('returns stdout untrimmed, and feeds stdin when given', () => {
    expect(git(['ls-files'], { cwd: repo })).toBe('a.txt\n')
    expect(git(['hash-object', '--stdin'], { cwd: repo, input: 'one\n' }).trim()).toMatch(/^[0-9a-f]{40,64}$/)
  })

  it('throws with git\'s exit code and stderr', () => {
    expect(() => git(['rev-parse', '--verify', 'no-such-ref'], { cwd: repo })).toThrow(/fatal/)
  })

  it('shows a file at a ref, and answers undefined where git cannot', () => {
    expect(gitShow(first, 'a.txt', { cwd: repo })).toBe('one\n')
    expect(gitShow(first, 'missing.txt', { cwd: repo })).toBeUndefined()
    expect(gitShow('no-such-ref', 'a.txt', { cwd: repo })).toBeUndefined()
  })

  it('names the merge base, and throws where there is none', () => {
    expect(mergeBaseOf('main', 'HEAD', { cwd: repo })).toBe(first)
    expect(() => mergeBaseOf('no-such-ref', 'HEAD', { cwd: repo })).toThrow()
  })

  it('lists tracked files, and throws outside a work tree', () => {
    expect(trackedFiles(repo)).toEqual(['a.txt'])
    const outside = mkdtempSync(join(tmpdir(), 'orivon-cli-nogit-'))
    try { expect(() => trackedFiles(outside)).toThrow() } finally { rmSync(outside, { recursive: true, force: true }) }
  })
})

describe('commandLine', () => {
  it('spawns the command directly, with no shell, off Windows', () => {
    expect(commandLine('npx', ['electron-vite', 'build'], 'linux'))
      .toEqual({ file: 'npx', args: ['electron-vite', 'build'], shell: false })
  })

  it('runs an npm .cmd shim through cmd.exe as one string on Windows, never as an args array', () => {
    expect(commandLine('npx', ['vitest', 'run', '--config', 'test/vitest.e2e.config.ts'], 'win32'))
      .toEqual({ file: 'npx vitest run --config test/vitest.e2e.config.ts', args: [], shell: true })
  })

  it('quotes an argument with a space or a shell character on Windows', () => {
    expect(commandLine('node', ['C:\\Users\\A B\\x.mjs', 'a&b', 'say "hi"'], 'win32').file)
      .toBe('node "C:\\Users\\A B\\x.mjs" "a&b" "say ""hi"""')
    expect(commandLine('node', ['C:\\dev\\x.mjs'], 'win32').file).toBe('node C:\\dev\\x.mjs')
  })

  it.runIf(process.platform === 'win32')('launches an npm .cmd shim for real on Windows', () => {
    const line = commandLine('npm', ['--version'])
    const result = spawnSync(line.file, line.args, { shell: line.shell, encoding: 'utf8' })
    expect(result.error).toBeUndefined()
    expect(result.status).toBe(0)
  })
})
