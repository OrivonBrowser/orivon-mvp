import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LibraryStore } from '../library-store.js'
import type { SubsystemContext } from '../../registry.js'

const published = vi.hoisted(() => ({ stores: [] as unknown[], problems: [] as Array<{ area: string, code?: string, summary: string }> }))

vi.mock('../../registry.js', () => ({ publishLibraries: (_ctx: unknown, store: unknown) => { published.stores.push(store) } }))
vi.mock('../../diagnostics/problem-hook.js', () => ({ noteProblem: (problem: { area: string, code?: string, summary: string }) => { published.problems.push(problem); return undefined } }))

const { librariesSubsystem, LIBRARIES_DIR } = await import('../libraries-subsystem.js')

let userData = ''
beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'orivon-libraries-subsystem-'))
  published.stores.length = 0
  published.problems.length = 0
})
afterEach(() => { rmSync(userData, { recursive: true, force: true }) })

const contextOf = (privateSession: boolean): SubsystemContext =>
  ({ privateSession, app: { getPath: () => userData } }) as unknown as SubsystemContext

describe('the libraries subsystem', () => {
  it('publishes the store under the profile for a normal window', async () => {
    await librariesSubsystem.afterReady?.(contextOf(false))
    expect(published.stores).toHaveLength(1)
    expect(typeof (published.stores[0] as LibraryStore).open).toBe('function')
    expect(existsSync(join(userData, LIBRARIES_DIR))).toBe(true)
  })

  it('sweeps a copy nothing names, and spares one that a record of the integrations writes the hash of', async () => {
    const root = join(userData, LIBRARIES_DIR)
    const named = 'a1'.repeat(32)
    const stray = 'b2'.repeat(32)
    mkdirSync(root, { recursive: true })
    mkdirSync(join(userData, 'integrations'))
    writeFileSync(join(root, 'index.json'), '{"version":1,"libraries":[]}')
    writeFileSync(join(root, `${named}.wasm`), 'a module')
    writeFileSync(join(root, `${stray}.wasm`), 'a module')
    writeFileSync(join(userData, 'integrations', 'installed.json'), `{"version":9,"rows":[{"declaration":{"hash":"${named}"}}]}`)
    await librariesSubsystem.afterReady?.(contextOf(false))
    expect(existsSync(join(root, `${named}.wasm`))).toBe(true)
    expect(existsSync(join(root, `${stray}.wasm`))).toBe(false)
  })

  it('spares a copy that a record of the integrations writes in another form than hexadecimal, and every copy while a record holds a value it cannot read', async () => {
    const root = join(userData, LIBRARIES_DIR)
    const named = 'a1'.repeat(32)
    const stray = 'b2'.repeat(32)
    mkdirSync(root, { recursive: true })
    mkdirSync(join(userData, 'integrations'))
    writeFileSync(join(root, 'index.json'), '{"version":1,"libraries":[]}')
    writeFileSync(join(root, `${named}.wasm`), 'a module')
    writeFileSync(join(root, `${stray}.wasm`), 'a module')
    writeFileSync(join(userData, 'integrations', 'installed.json'), `{"version":9,"rows":[{"declaration":{"hash":"sha256-${Buffer.from(named, 'hex').toString('base64')}"}}]}`)
    await librariesSubsystem.afterReady?.(contextOf(false))
    expect(existsSync(join(root, `${named}.wasm`))).toBe(true)
    expect(existsSync(join(root, `${stray}.wasm`))).toBe(false)
    writeFileSync(join(root, `${stray}.wasm`), 'a module')
    writeFileSync(join(userData, 'integrations', 'grants.json'), `{"version":9,"later":"${'q'.repeat(60)}"}`)
    await librariesSubsystem.afterReady?.(contextOf(false))
    expect(existsSync(join(root, `${stray}.wasm`))).toBe(true)
  })

  it('tells diagnostics, so the report names it, when the list of copies cannot be read', async () => {
    const root = join(userData, LIBRARIES_DIR)
    mkdirSync(root, { recursive: true })
    writeFileSync(join(root, 'index.json'), '{"version":2,"copies":[]}')
    writeFileSync(join(root, `${'a1'.repeat(32)}.wasm`), 'a module')
    await librariesSubsystem.afterReady?.(contextOf(false))
    expect(published.problems.map((problem) => [problem.area, problem.code])).toEqual([['libraries', 'index-unreadable']])
    expect(published.problems[0]?.summary).toContain('1 copy is left in place')
    expect(existsSync(join(root, `${'a1'.repeat(32)}.wasm`))).toBe(true)
  })

  it('publishes nothing and leaves no folder behind in a private session', async () => {
    await librariesSubsystem.afterReady?.(contextOf(true))
    expect(published.stores).toEqual([])
    expect(existsSync(join(userData, LIBRARIES_DIR))).toBe(false)
  })
})
