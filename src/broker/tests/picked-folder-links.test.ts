// A link already in a picked folder leads nowhere outside it, also when what it points at is not there yet.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createBroker } from '../index.js'
import { nodeFs } from '../adapters/node-fs-adapter.js'
import { rejection } from '../handles/tests/handles.test-helpers.js'
import { APP, baseDeps, manifestWith } from './index.test-helpers.js'
import type { FailableDirectoryHandle } from '../handles/handle-contracts.js'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

interface Setting { outside: string, picked: string, folder: FailableDirectoryHandle }

async function setUp (): Promise<Setting> {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'orivon-links-')))
  dirs.push(base)
  const outside = join(base, 'outside')
  const picked = join(base, 'picked')
  mkdirSync(outside)
  mkdirSync(join(picked, 'sub'), { recursive: true })
  const broker = createBroker(baseDeps({ fs: nodeFs(join(base, 'profile')), pickPath: async () => ({ canceled: false, paths: [picked] }) }))
  await broker.registerApp(APP, manifestWith({}))
  return { outside, picked, folder: await broker.fs.userSelected(APP, { directory: true }) as FailableDirectoryHandle }
}

const one = new Uint8Array([49])
const denied = async (work: Promise<unknown>): Promise<void> => { expect((await rejection(work)).code).toBe('denied') }

describe('a link whose target is missing', () => {
  it('writes nothing outside the folder, by any spelling of the link', async () => {
    const { outside, picked, folder } = await setUp()
    symlinkSync(join(outside, 'gone'), join(picked, 'stale'))
    symlinkSync('../outside/gone', join(picked, 'relative'))
    symlinkSync('stale', join(picked, 'chained'))
    symlinkSync('sub/up/../gone', join(picked, 'dotdot'))
    symlinkSync(outside, join(picked, 'sub', 'up'))

    for (const name of ['stale', 'relative', 'chained', 'dotdot']) {
      await denied(folder.writeFile(name, one))
      await denied(folder.open(name, 'w'))
    }
    expect(existsSync(join(outside, 'gone'))).toBe(false)
  })

  it('that stays inside the folder is written through, as before', async () => {
    const { picked, folder } = await setUp()
    symlinkSync('sub/later', join(picked, 'ahead'))
    symlinkSync(join(picked, 'sub', 'other'), join(picked, 'absolute'))

    await folder.writeFile('ahead', one)
    await folder.writeFile('absolute', one)

    expect(readFileSync(join(picked, 'sub', 'later'), 'utf8')).toBe('1')
    expect(readFileSync(join(picked, 'sub', 'other'), 'utf8')).toBe('1')
  })

  it('a path that does not exist yet is still made, however deep', async () => {
    const { folder } = await setUp()
    await folder.mkdir('a/b/c', { recursive: true })
    await folder.writeFile('a/b/c/d', one)
  })
})
