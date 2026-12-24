import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import type { watch as fsWatch } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LIMITS } from '../../contracts/index.js'
import type { FolderChange } from '../../contracts/index.js'
import { createFolderWatcher, watchSupply } from '../adapters/folder-watcher.js'
import { createFolderWatches, MOST_CHANGES } from '../capabilities/folder-watch.js'
import type { BrokerFolderWatch, FolderWatches, WatchNews } from '../capabilities/folder-watch.js'

const APP = 'https://app.example'
let outside: string
let folder: string
let watches: FolderWatches
let opened: BrokerFolderWatch[]

beforeEach(() => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'orivon-watch-')))
  folder = join(base, 'picked')
  outside = join(base, 'outside')
  mkdirSync(folder)
  mkdirSync(outside)
  watches = createFolderWatches(createFolderWatcher(), Date.now)
  opened = []
})

afterEach(() => {
  for (const watch of opened) watch.close()
  expect(watches.held()).toBe(0)
  rmSync(join(folder, '..'), { recursive: true, force: true })
})

async function watch (recursive = false, path = folder, from = watches): Promise<BrokerFolderWatch> {
  const made = await from.open(APP, path, recursive)
  opened.push(made)
  return made
}

/** Every path heard, read until `enough` says so. The number and kinds of events differ between systems. */
async function hear (from: BrokerFolderWatch, enough: (heard: Map<string, FolderChange['kind']>, news: WatchNews) => boolean): Promise<Map<string, FolderChange['kind']>> {
  const heard = new Map<string, FolderChange['kind']>()
  for (;;) {
    const news = await from.next()
    for (const change of news.changes) heard.set(change.path, change.kind)
    if (enough(heard, news)) return heard
    if (news.done) throw new Error(`ended having heard ${[...heard.keys()].join()}`)
  }
}
const hearAll = async (from: BrokerFolderWatch, ...paths: string[]): Promise<Map<string, FolderChange['kind']>> =>
  await hear(from, (heard) => paths.every((path) => heard.has(path)))

describe('DirectoryHandle.watch', () => {
  it('ends when Windows names the watched folder by its full path, which it repeats until the watch closes', async () => {
    let say: (type: string, name: string) => void = () => {}
    let closed = 0
    const system = ((_path: string, _options: unknown, listener: typeof say) => {
      say = listener
      return { on: () => {}, close: () => { closed += 1 } }
    }) as unknown as typeof fsWatch
    const watching = await watch(true, folder, createFolderWatches(createFolderWatcher('win32', system), Date.now))
    say('rename', 'a.txt')
    say('rename', `\\\\?\\C:\\picked`)
    say('rename', `\\\\?\\C:\\picked`)
    const heard = await hear(watching, (_heard, news) => news.done)
    expect([...heard]).toEqual([['a.txt', 'entry'], ['.', 'entry']])
    expect(closed).toBe(1)
  })

  it('hears a file made, written, renamed and removed by another program', async () => {
    const watching = await watch()
    execFileSync(process.execPath, ['-e', 'require("node:fs").writeFileSync(process.argv[1], "1")', join(folder, 'a.txt')])
    await hearAll(watching, 'a.txt')
    writeFileSync(join(folder, 'a.txt'), '22')
    await hearAll(watching, 'a.txt')
    renameSync(join(folder, 'a.txt'), join(folder, 'b.txt'))
    await hearAll(watching, 'a.txt', 'b.txt')
    rmSync(join(folder, 'b.txt'))
    await hearAll(watching, 'b.txt')
  })

  it('hears only the one folder unless asked for the folders below, those made in one go included', async () => {
    mkdirSync(join(folder, 'old'))
    const flat = await watch()
    const deep = await watch(true)
    mkdirSync(join(folder, 'x/y/z'), { recursive: true })
    writeFileSync(join(folder, 'x/y/z/f'), '1')
    writeFileSync(join(folder, 'old/g'), '1')
    await hearAll(deep, 'x', 'x/y', 'x/y/z', 'x/y/z/f', 'old/g')
    writeFileSync(join(folder, 'x/y/z/later'), '1')
    await hearAll(deep, 'x/y/z/later')
    writeFileSync(join(folder, 'last'), '1')
    const heard = await hearAll(flat, 'last')
    expect([...heard.keys()].filter((path) => path.includes('/'))).toEqual([])
  })

  it('follows a folder renamed inside a recursive watch, and lets go of one removed', async () => {
    mkdirSync(join(folder, 'a/b'), { recursive: true })
    const deep = await watch(true)
    renameSync(join(folder, 'a'), join(folder, 'c'))
    await hearAll(deep, 'a', 'c')
    writeFileSync(join(folder, 'c/b/f'), '1')
    await hearAll(deep, 'c/b/f')
    rmSync(join(folder, 'c'), { recursive: true })
    await hearAll(deep, 'c')
    if (process.platform === 'linux') await expect.poll(() => watches.held()).toBe(1)
  })

  it('never follows a link: a change behind one is not heard, and a link is no folder to watch', async () => {
    writeFileSync(join(outside, 'secret'), '1')
    symlinkSync(outside, join(folder, 'there'), 'junction')
    await expect(watches.open(APP, join(folder, 'there'), false)).rejects.toMatchObject({ code: 'notFound' })
    const deep = await watch(true)
    symlinkSync(outside, join(folder, 'made'), 'junction')
    await hearAll(deep, 'made')
    writeFileSync(join(outside, 'behind'), '1')
    writeFileSync(join(folder, 'after'), '1')
    const heard = await hearAll(deep, 'after')
    expect([...heard.keys()].filter((path) => path.includes('behind'))).toEqual([])
  })

  it('a second wait answers the first with nothing, for the changes and for the end alike', async () => {
    const watching = await watch()
    const [first, firstEnd] = [watching.next(), watching.ended()]
    const [second, secondEnd] = [watching.next(), watching.ended()]
    await expect(first).resolves.toEqual({ changes: [], done: false })
    await expect(firstEnd).resolves.toEqual({ changes: [], done: false })
    watching.close()
    await expect(second).resolves.toEqual({ changes: [], done: true })
    await expect(secondEnd).resolves.toEqual({ changes: [], done: true })
  })

  it('a burst past the bound is one missed for the folder', async () => {
    const watching = await watch()
    for (let i = 0; i < MOST_CHANGES + 200; i++) writeFileSync(join(folder, `f${i}`), '')
    await new Promise((resolve) => { setTimeout(resolve, 300) })
    const news = await watching.next()
    expect(news.changes).toEqual([{ kind: 'missed', path: '.' }])
  })

  it('two watches on one folder both hear, and closing one leaves the other', async () => {
    const one = await watch()
    const two = await watch()
    writeFileSync(join(folder, 'a'), '1')
    await hearAll(one, 'a')
    await hearAll(two, 'a')
    one.close()
    await expect(one.next()).resolves.toEqual({ changes: [], done: true })
    writeFileSync(join(folder, 'b'), '1')
    await hearAll(two, 'b')
    expect(watches.held()).toBe(1)
  })

  it('a folder that goes away ends the watch after a last entry for itself', async () => {
    const child = join(folder, 'child')
    mkdirSync(child)
    const watching = await watch(true, child)
    const ended = watching.ended()
    rmSync(child, { recursive: true })
    const heard = await hear(watching, (_heard, news) => news.done)
    expect(heard.get('.')).toBe('entry')
    await expect(ended).resolves.toMatchObject({ done: true })
    expect(watches.held()).toBe(0)
  })

  it('a folder moved away ends the watch', async () => {
    const child = join(folder, 'child')
    mkdirSync(child)
    const watching = await watch(false, child)
    renameSync(child, join(folder, 'moved'))
    await hear(watching, (_heard, news) => news.done)
    expect(watches.held()).toBe(0)
  })

  it('a change of the folder itself names no child that is not there', async () => {
    const child = join(folder, 'child')
    mkdirSync(child)
    const watching = await watch(true, child)
    const { utimesSync, chmodSync } = await import('node:fs')
    chmodSync(child, 0o700)
    utimesSync(child, new Date(), new Date())
    writeFileSync(join(child, 'f'), '1')
    const heard = await hearAll(watching, 'f')
    expect([...heard.keys()]).toEqual(['f'])
  })

  it('the pick taken back ends the watch as revoked, with nothing further', async () => {
    const watching = await watch()
    writeFileSync(join(folder, 'a'), '1')
    watching.finish('revoked')
    await expect(watching.next()).resolves.toEqual({ changes: [], done: true, code: 'revoked' })
    expect(watches.held()).toBe(0)
  })

  it.runIf(process.platform === 'linux')('refuses past the browser-wide supply, and ends a watch whose folders grow past it', async () => {
    const real = createFolderWatcher()
    const small = createFolderWatches({ supply: () => 3, watch: real.watch }, Date.now)
    mkdirSync(join(folder, 'a'))
    mkdirSync(join(folder, 'b'))
    const deep = await watch(true, folder, small)
    await expect(small.open(APP, folder, false)).rejects.toMatchObject({ code: 'limit' })
    mkdirSync(join(folder, 'c'))
    await expect(deep.ended()).resolves.toEqual({ changes: [], done: true, code: 'limit' })
    expect(small.held()).toBe(0)
    mkdirSync(join(folder, 'd'))
    await expect(small.open(APP, folder, true)).rejects.toMatchObject({ code: 'limit' })
    expect(small.held()).toBe(0)
  })

  it('one app holds at most LIMITS.watchedFolders', async () => {
    const counting = createFolderWatches({ supply: () => 1e9, watch: async ({ budget }) => { let n = 0; while (budget.take()) n++; return { close: () => { while (n-- > 0) budget.give() } } } }, Date.now)
    await watch(true, folder, counting)
    expect(counting.held(APP)).toBe(LIMITS.watchedFolders)
  })

  it('takes at most a quarter of the person\'s supply', () => {
    expect(watchSupply('linux', () => '8192\n')).toBe(2048)
    expect(watchSupply('linux', () => '1048576')).toBe(32_768)
    expect(watchSupply('linux', () => { throw new Error('no /proc') })).toBe(2048)
  })
})
