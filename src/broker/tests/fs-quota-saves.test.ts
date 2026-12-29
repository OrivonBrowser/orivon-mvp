// A save that does not make the files bigger costs no quota, however it is written: a truncating open, a picked
// folder's writeFile, rename or rm, and a stream over a file that is already there.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createBroker } from '../index.js'
import { nodeFs } from '../adapters/node-fs-adapter.js'
import { rejection } from '../handles/tests/handles.test-helpers.js'
import { APP, baseDeps, manifestWith } from './index.test-helpers.js'
import type { Broker } from '../broker-contracts.js'
import type { FailableDirectoryHandle, FailableFileHandle } from '../handles/handle-contracts.js'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

function tempDir (): string {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-quota-'))
  dirs.push(dir)
  return dir
}

async function setUp (quotaBytes = 1000): Promise<{ broker: Broker, picked: string, folder: () => Promise<FailableDirectoryHandle> }> {
  const picked = tempDir()
  const broker = createBroker(baseDeps({ fs: nodeFs(tempDir()), pickPath: async () => ({ canceled: false, paths: [picked] }) }))
  await broker.registerApp(APP, manifestWith({ fs: { quotaBytes } }))
  await broker.grant(APP, 'fs', [])
  return { broker, picked, folder: async () => await broker.fs.userSelected(APP, { directory: true }) as FailableDirectoryHandle }
}

const bytes = (n: number): Uint8Array => new Uint8Array(n)
const save = async (file: FailableFileHandle): Promise<void> => {
  await file.write({ position: 0, data: bytes(300) })
  await file.close()
}

describe('saving the same document again and again', () => {
  it('through a truncating open of the app\'s own file', async () => {
    const { broker } = await setUp()
    for (let i = 0; i < 10; i++) await save(await broker.fs.open(APP, 'doc', i % 2 === 0 ? 'w' : 'w+'))
  })

  it('through a picked folder\'s writeFile', async () => {
    const { folder } = await setUp()
    const handle = await folder()
    for (let i = 0; i < 10; i++) await handle.writeFile('doc', bytes(300))
  })

  it('through a truncating open in a picked folder', async () => {
    const { folder } = await setUp()
    const handle = await folder()
    for (let i = 0; i < 10; i++) await save(await handle.open('doc', 'w'))
  })

  it('through a temporary file renamed over it, or removed and written again, in a picked folder', async () => {
    const { folder } = await setUp()
    const handle = await folder()
    for (let i = 0; i < 10; i++) {
      await handle.writeFile('doc.tmp', bytes(300))
      await handle.rename('doc.tmp', 'doc')
    }
    for (let i = 0; i < 10; i++) {
      await handle.rm('doc')
      await handle.writeFile('doc', bytes(300))
    }
  })

  it('through a stream over a file already there', async () => {
    const { broker } = await setUp()
    await broker.fs.writeFile(APP, 'doc', bytes(600))
    const file = await broker.fs.open(APP, 'doc', 'r+')
    for (let i = 0; i < 5; i++) {
      const writer = file.writable().getWriter()
      await writer.write(bytes(300))
      await writer.write(bytes(300))
      await writer.close()
    }
    await file.close()
  })
})

describe('the limit still holds', () => {
  it('a stream is refused where it grows the file past the quota', async () => {
    const { broker } = await setUp()
    const file = await broker.fs.open(APP, 'doc', 'w+')
    const writer = file.writable().getWriter()
    await writer.write(bytes(600))
    expect((await rejection(writer.write(bytes(600)))).code).toBe('limit')
  })

  it('shrinking or removing a picked file that was never charged gives no room for more of the app\'s own', async () => {
    const { broker, picked, folder } = await setUp()
    writeFileSync(join(picked, 'big'), 'x'.repeat(5000))
    writeFileSync(join(picked, 'other'), 'x'.repeat(5000))
    await broker.fs.writeFile(APP, 'own', bytes(900))
    const handle = await folder()

    const file = await handle.open('big', 'r+')
    await file.truncate(0)
    await handle.writeFile('other', bytes(0))

    expect((await rejection(broker.fs.writeFile(APP, 'more', bytes(200)))).code).toBe('limit')
  })
})
