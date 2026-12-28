// What a picked folder's call checked is still what it opens: no rename runs beside it, and the picked folder is
// never taken to be somewhere else than where it was picked.

import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createBroker } from '../index.js'
import { nodeFs } from '../adapters/node-fs-adapter.js'
import { rejection } from '../handles/tests/handles.test-helpers.js'
import { APP, baseDeps, manifestWith, stubFs } from './index.test-helpers.js'
import type { BrokerFs, CreateBrokerOptions } from '../broker-contracts.js'
import type { FailableDirectoryHandle } from '../handles/handle-contracts.js'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

async function folders (fs: BrokerFs, ...picks: string[]): Promise<FailableDirectoryHandle[]> {
  const pickPath: CreateBrokerOptions['pickPath'] = async () => ({ canceled: false, paths: [picks.shift() as string] })
  const broker = createBroker(baseDeps({ fs, pickPath }))
  await broker.registerApp(APP, manifestWith({}))
  const handles: FailableDirectoryHandle[] = []
  for (let left = picks.length; left > 0; left--) handles.push(await broker.fs.userSelected(APP, { directory: true }) as FailableDirectoryHandle)
  return handles
}

/** A filesystem whose readFile and rename wait to be let go, and which says what reached it. */
function held (): { fs: BrokerFs, log: string[], let: (name: string) => void } {
  const log: string[] = []
  const waiting = new Map<string, () => void>()
  const wait = async (name: string): Promise<void> => {
    log.push(name)
    await new Promise<void>((resolve) => { waiting.set(name, resolve) })
  }
  const fs: BrokerFs = {
    ...stubFs({}),
    realpathSync: (path) => path,
    readFile: async (path) => { await wait(`read ${path}`); return new Uint8Array() },
    rename: async (from) => { await wait(`rename ${from}`) }
  }
  return { fs, log, let: (name) => { waiting.get(name)?.() } }
}

const turn = async (): Promise<void> => { await new Promise((resolve) => { setImmediate(resolve) }) }

describe('a rename in a picked folder', () => {
  it('waits for the calls before it, and the calls after it wait for the rename', async () => {
    const disk = held()
    const [folder] = await folders(disk.fs, '/picked') as [FailableDirectoryHandle]
    const all = Promise.all([folder.readFile('a'), folder.rename('from', 'to'), folder.readFile('b')])

    await turn()
    expect(disk.log).toEqual(['read /picked/a'])
    disk.let('read /picked/a')
    await turn()
    expect(disk.log).toEqual(['read /picked/a', 'rename /picked/from'])
    disk.let('rename /picked/from')
    await turn()
    expect(disk.log.at(-1)).toBe('read /picked/b')
    disk.let('read /picked/b')
    await all
  })

  it('holds up a folder inside its own, and no other', async () => {
    const disk = held()
    const [outer, inner, apart] = await folders(disk.fs, '/picked', '/picked/inner', '/elsewhere') as [FailableDirectoryHandle, FailableDirectoryHandle, FailableDirectoryHandle]
    const all = Promise.all([outer.rename('from', 'to'), inner.readFile('a'), apart.readFile('a')])

    await turn()
    expect([...disk.log].sort()).toEqual(['read /elsewhere/a', 'rename /picked/from'])
    disk.let('rename /picked/from')
    disk.let('read /elsewhere/a')
    await turn()
    disk.let('read /picked/inner/a')
    await all
  })
})

describe('a picked folder replaced by a link', () => {
  it('is refused, not followed', async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'orivon-root-')))
    dirs.push(base)
    const parent = join(base, 'parent')
    const child = join(parent, 'child')
    mkdirSync(child, { recursive: true })
    mkdirSync(join(parent, 'deep', 'er'), { recursive: true })
    mkdirSync(join(base, 'keep'))
    writeFileSync(join(base, 'keep', 'secret'), 'no')
    // Inside the parent from where it is, outside it from where the app can move it.
    symlinkSync('../keep', join(parent, 'deep', 'er', 'link'))
    const [outer, inner] = await folders(nodeFs(join(base, 'profile')), parent, child) as [FailableDirectoryHandle, FailableDirectoryHandle]

    await outer.rename('child', 'gone')
    await outer.rename('deep/er/link', 'child')

    const calls = { readFile: inner.readFile('secret'), readdir: inner.readdir(), stat: inner.stat(), writeFile: inner.writeFile('new', new Uint8Array([1])), watch: inner.watch() }
    const codes = await Promise.all(Object.entries(calls).map(async ([name, call]) => [name, (await rejection(call)).code]))
    expect(Object.fromEntries(codes)).toEqual({ readFile: 'denied', readdir: 'denied', stat: 'denied', writeFile: 'denied', watch: 'denied' })
  })
})
