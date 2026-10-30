import { randomUUID } from 'node:crypto'
import { mkdtemp, readdir, readFile, symlink, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { nodeLoaderStorage } from '../node-storage.js'
import { appRootDirectoryName } from '../storage.js'
import { ORIGIN, utf8 } from '../../tests/test-helpers.js'

async function freshStorage (): Promise<{ storage: ReturnType<typeof nodeLoaderStorage>, appDir: string }> {
  const userData = await mkdtemp(join(tmpdir(), 'orivon-staging-'))
  return { storage: nodeLoaderStorage(userData), appDir: join(userData, 'apps', appRootDirectoryName(ORIGIN)) }
}

async function collect (chunks: AsyncIterable<Uint8Array>): Promise<string> {
  const parts: Uint8Array[] = []
  for await (const chunk of chunks) parts.push(chunk)
  return Buffer.concat(parts).toString('utf8')
}

describe('nodeLoaderStorage staging', () => {
  it('a staged file is invisible to readAsset until committed, then replaces the asset in place', async () => {
    const { storage } = await freshStorage()
    await storage.writeAsset(ORIGIN, '/app.js', utf8('old'))

    const writer = await storage.openStaged(ORIGIN, await storage.beginStaging(ORIGIN))
    await writer.write(utf8('ne'))
    await writer.write(utf8('w'))
    await writer.close()
    expect(new TextDecoder().decode(await storage.readAsset(ORIGIN, '/app.js'))).toBe('old')

    const staged = await storage.readStaged(ORIGIN, writer.id)
    expect(staged?.byteLength).toBe(3)
    expect(await collect(staged!.chunks)).toBe('new')

    await storage.commitStaged(ORIGIN, writer.id, '/app.js')
    expect(new TextDecoder().decode(await storage.readAsset(ORIGIN, '/app.js'))).toBe('new')
    expect(await storage.readStaged(ORIGIN, writer.id)).toBeUndefined()
  })

  it('staging lives beside code/, never inside it, and clearing an area removes it and the folder with it', async () => {
    const { storage, appDir } = await freshStorage()
    const area = await storage.beginStaging(ORIGIN)
    const writer = await storage.openStaged(ORIGIN, area)
    await writer.close()

    expect(await readdir(join(appDir, 'staging'))).toEqual([area])
    expect(writer.id.startsWith(`${area}/`)).toBe(true)
    await storage.clearStaging(ORIGIN, area)
    await expect(readdir(join(appDir, 'staging'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await storage.readStaged(ORIGIN, writer.id)).toBeUndefined()
  })

  it('refuses a staged id it did not issue rather than joining it into a path', async () => {
    const { storage } = await freshStorage()
    expect(await storage.readStaged(ORIGIN, '../pin.json')).toBeUndefined()
    await expect(storage.commitStaged(ORIGIN, '../pin.json', '/x.js')).rejects.toThrow()
  })

  it('refuses a staging directory that is a symlink', async () => {
    const { storage, appDir } = await freshStorage()
    await mkdir(appDir, { recursive: true })
    const elsewhere = await mkdtemp(join(tmpdir(), 'orivon-staging-target-'))
    await symlink(elsewhere, join(appDir, 'staging'))

    await expect(storage.beginStaging(ORIGIN)).rejects.toThrow(/not a directory Orivon created/)
    await expect(storage.clearStaging(ORIGIN, '0'.repeat(36))).rejects.toThrow(/not a directory Orivon created/)
    await expect(storage.sweepStaging(ORIGIN)).rejects.toThrow(/not a directory Orivon created/)
  })

  it('writes the pin and a written asset without leaving a temporary file behind', async () => {
    const { storage, appDir } = await freshStorage()
    await storage.writeAsset(ORIGIN, '/index.html', utf8('<h1>hi</h1>'))
    await storage.writePin(ORIGIN, { schema: 1, origin: ORIGIN, bundleHash: 'sha256:' + 'a'.repeat(64), assets: [], version: '1.0.0', pinnedAt: 0 } as never)

    expect(JSON.parse(await readFile(join(appDir, 'pin.json'), 'utf8'))).toMatchObject({ origin: ORIGIN })
    expect(await readdir(join(appDir, 'staging'))).toEqual([])
  })

  it('readAssetStream reports the size and streams the bytes of a written asset, and undefined for a missing one', async () => {
    const { storage } = await freshStorage()
    await storage.writeAsset(ORIGIN, '/data.bin', utf8('0123456789'))

    const stream = await storage.readAssetStream(ORIGIN, '/data.bin')
    expect(stream?.byteLength).toBe(10)
    expect(await collect(stream!.chunks)).toBe('0123456789')
    expect(await storage.readAssetStream(ORIGIN, '/missing.bin')).toBeUndefined()
  })

  it('clearing one fetch\'s area leaves every file of another fetch\'s area, and a pin write beside them, untouched', async () => {
    const { storage, appDir } = await freshStorage()
    const kept = await storage.beginStaging(ORIGIN)
    const other = await storage.beginStaging(ORIGIN)
    const writer = await storage.openStaged(ORIGIN, kept)
    await writer.write(utf8('kept'))
    await writer.close()
    const discarded = await storage.openStaged(ORIGIN, other)
    await discarded.write(utf8('discarded'))

    await storage.clearStaging(ORIGIN, other)
    await discarded.close()
    await storage.writePin(ORIGIN, { schema: 1, origin: ORIGIN, bundleHash: 'sha256:' + 'a'.repeat(64), assets: [], version: '1.0.0', pinnedAt: 0 } as never)
    await storage.clearStaging(ORIGIN, other)

    expect(await collect((await storage.readStaged(ORIGIN, writer.id))!.chunks)).toBe('kept')
    expect(await storage.readStaged(ORIGIN, discarded.id)).toBeUndefined()
    await expect(storage.openStaged(ORIGIN, other)).rejects.toThrow(/not a staging area/)
    expect(await readdir(join(appDir, 'staging'))).toEqual([kept])
  })

  it('beginning an area removes the areas an earlier run left, and never one this process holds', async () => {
    const { storage, appDir } = await freshStorage()
    const held = await storage.beginStaging(ORIGIN)
    const heldFile = await storage.openStaged(ORIGIN, held)
    await heldFile.close()
    const stale = join(appDir, 'staging', randomUUID())
    await mkdir(stale, { recursive: true })
    await writeFile(join(stale, randomUUID()), 'left by a crash')
    await writeFile(join(appDir, 'staging', randomUUID()), 'left by a crash of the earlier layout')

    const next = await storage.beginStaging(ORIGIN)
    await (await storage.openStaged(ORIGIN, next)).close()

    expect((await readdir(join(appDir, 'staging'))).sort()).toEqual([held, next].sort())
    expect(await storage.readStaged(ORIGIN, heldFile.id)).toBeDefined()
  })

  it('sweepStaging removes what no fetch holds, and the folder with it', async () => {
    const { storage, appDir } = await freshStorage()
    const stale = join(appDir, 'staging', randomUUID())
    await mkdir(stale, { recursive: true })
    await writeFile(join(stale, randomUUID()), 'left by a crash')

    await storage.sweepStaging(ORIGIN)

    await expect(readdir(join(appDir, 'staging'))).rejects.toMatchObject({ code: 'ENOENT' })
    const held = await storage.beginStaging(ORIGIN)
    await (await storage.openStaged(ORIGIN, held)).close()
    await storage.sweepStaging(ORIGIN)
    expect(await readdir(join(appDir, 'staging'))).toEqual([held])
  })

  it('atomic writes and areas begun and cleared at once never fail one another', async () => {
    const { storage } = await freshStorage()
    const fetches = Array.from({ length: 40 }, async (_, i) => {
      const area = await storage.beginStaging(ORIGIN)
      const writer = await storage.openStaged(ORIGIN, area)
      await writer.write(utf8(`file ${String(i)}`))
      await writer.close()
      expect(await collect((await storage.readStaged(ORIGIN, writer.id))!.chunks)).toBe(`file ${String(i)}`)
      await storage.clearStaging(ORIGIN, area)
    })
    const writes = Array.from({ length: 40 }, async (_, i) => {
      await storage.writeUpdateCheck(ORIGIN, { checkedAt: i } as never)
    })
    await Promise.all([...fetches, ...writes])
  })

  it('refuses a staging area name it did not issue', async () => {
    const { storage } = await freshStorage()
    await expect(storage.openStaged(ORIGIN, '../code')).rejects.toThrow(/not a staging area/)
    await expect(storage.clearStaging(ORIGIN, '../code')).rejects.toThrow(/not a staging area/)
  })
})
