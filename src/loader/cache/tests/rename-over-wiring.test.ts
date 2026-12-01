import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nodeLoaderStorage } from '../node-storage.js'
import { appRootDirectoryName } from '../storage.js'
import { ORIGIN, utf8 } from '../../tests/test-helpers.js'

// A held file is refused by Windows alone, so the run names the system and the rename refuses the first two tries,
// then does what it would do: that is what the loader's three renames over an app file must live through.
const held = vi.hoisted(() => ({ refusals: 0, attempts: 0 }))

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...actual,
    rename: async (from: string, to: string) => {
      held.attempts += 1
      if (held.refusals > 0) {
        held.refusals -= 1
        throw Object.assign(new Error(`EPERM: operation not permitted, rename '${from}' -> '${to}'`), { code: 'EPERM' })
      }
      return await actual.rename(from, to)
    }
  }
})

const system = process.platform

afterEach(() => {
  Object.defineProperty(process, 'platform', { value: system })
  held.refusals = 0
  held.attempts = 0
})

function onWindows (refusals: number): void {
  Object.defineProperty(process, 'platform', { value: 'win32' })
  held.refusals = refusals
  held.attempts = 0
}

async function freshStorage (): Promise<{ storage: ReturnType<typeof nodeLoaderStorage>, home: string }> {
  const home = await mkdtemp(join(tmpdir(), 'orivon-rename-'))
  return { storage: nodeLoaderStorage(home), home }
}

const pinned = (home: string, path: string): string => join(home, 'apps', appRootDirectoryName(ORIGIN), 'code', path)

describe('the loader\'s renames over an app file, on a system that refuses to replace a held one', () => {
  it('writeAsset (an atomic write) lands after two refusals', async () => {
    const { storage, home } = await freshStorage()
    await storage.writeAsset(ORIGIN, '/index.html', utf8('build A'))
    onWindows(2)
    await storage.writeAsset(ORIGIN, '/index.html', utf8('build B'))
    expect(held.attempts).toBe(3)
    expect(await readFile(pinned(home, 'index.html'), 'utf8')).toBe('build B')
  })

  it('commitStaged lands after two refusals', async () => {
    const { storage, home } = await freshStorage()
    await storage.writeAsset(ORIGIN, '/index.html', utf8('build A'))
    const area = await storage.beginStaging(ORIGIN)
    const writer = await storage.openStaged(ORIGIN, area)
    await writer.write(utf8('build B'))
    await writer.close()
    onWindows(2)
    await storage.commitStaged(ORIGIN, writer.id, '/index.html')
    expect(held.attempts).toBe(3)
    expect(await readFile(pinned(home, 'index.html'), 'utf8')).toBe('build B')
  })

  it('linkAsset (a pinned file replaced by a link) lands after two refusals', async () => {
    const { storage, home } = await freshStorage()
    await storage.writeAsset(ORIGIN, '/lib/held.wasm', utf8('the same bytes'))
    const shared = join(home, 'held.wasm')
    await writeFile(shared, utf8('the same bytes'))
    const current = await storage.openAsset(ORIGIN, '/lib/held.wasm')
    await current?.close()
    onWindows(2)
    expect(await storage.linkAsset!(ORIGIN, '/lib/held.wasm', shared, current!.identity)).toBe(true)
    expect(held.attempts).toBe(3)
  })

  it('nothing else is tried again: a rename refused with ENOENT is thrown at once', async () => {
    const { storage, home } = await freshStorage()
    await mkdir(join(home, 'apps'), { recursive: true })
    onWindows(0)
    await expect(storage.commitStaged(ORIGIN, `${'0'.repeat(8)}-0000-0000-0000-${'0'.repeat(12)}/${'1'.repeat(8)}-1111-1111-1111-${'1'.repeat(12)}`, '/index.html')).rejects.toMatchObject({ code: 'ENOENT' })
    expect(held.attempts).toBe(1)
  })
})
