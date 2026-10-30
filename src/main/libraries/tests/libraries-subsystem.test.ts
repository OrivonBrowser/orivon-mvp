import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LibraryStore } from '../library-store.js'
import type { SubsystemContext } from '../../registry.js'

const published = vi.hoisted(() => ({ stores: [] as unknown[] }))

vi.mock('../../registry.js', () => ({ publishLibraries: (_ctx: unknown, store: unknown) => { published.stores.push(store) } }))

const { librariesSubsystem, LIBRARIES_DIR } = await import('../libraries-subsystem.js')

let userData = ''
beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'orivon-libraries-subsystem-'))
  published.stores.length = 0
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

  it('publishes nothing and leaves no folder behind in a private session', async () => {
    await librariesSubsystem.afterReady?.(contextOf(true))
    expect(published.stores).toEqual([])
    expect(existsSync(join(userData, LIBRARIES_DIR))).toBe(false)
  })
})
