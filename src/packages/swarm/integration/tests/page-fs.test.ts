import { describe, expect, it } from 'vitest'
import { MAX_OPEN_FILES, createPageFiles } from '../page-fs.js'
import { createMemoryStore } from '../page-store.js'

const text = (value: string): Uint8Array => new TextEncoder().encode(value)
const code = async (work: Promise<unknown>): Promise<unknown> => await work.then(() => undefined, (error: { code?: unknown }) => error.code)

async function write (files: Awaited<ReturnType<typeof createPageFiles>>, path: string, value: string): Promise<void> {
  const handle = await files.fs.open(path, 'w')
  await handle.write({ position: 0, data: text(value) })
  await handle.close()
}

describe('the node\'s files over the page\'s storage', () => {
  it('neither shows the node what the page\'s vault keeps in the same store nor lets it touch it', async () => {
    const store = createMemoryStore()
    await store.put('vault/feed.one', text('sealed'))
    const files = await createPageFiles(store)
    expect(await files.fs.readdir('.')).toEqual([])
    expect(await code(files.fs.stat('vault/feed.one'))).toBe('notFound')
    expect(await code(files.fs.open('vault/feed.one', 'r'))).toBe('notFound')
    expect(await code(files.fs.open('vault/feed.two', 'w'))).toBe('denied')
    expect(await code(files.fs.mkdir('vault', { recursive: true }))).toBe('denied')
    expect(await code(files.fs.rm('vault', { recursive: true }))).toBe('denied')
    await write(files, 'peers.json', '[]')
    expect(await code(files.fs.rename('peers.json', 'vault/feed.one'))).toBe('denied')
    expect(new TextDecoder().decode(await store.get('vault/feed.one'))).toBe('sealed')
  })

  it('keeps what a closed file held across a new page, and nothing the node keeps only for the run', async () => {
    const store = createMemoryStore()
    const first = await createPageFiles(store, { keep: (path) => path !== 'identity.json' })
    await write(first, 'peers.json', '[1]')
    await write(first, 'identity.json', 'secret')
    await first.fs.mkdir('state/deep', { recursive: true })
    await write(first, 'state/deep/db', 'rows')
    expect([...await store.keys()].sort()).toEqual(['peers.json', 'state/deep/db'])
    const second = await createPageFiles(store)
    const read = await second.fs.open('state/deep/db', 'r')
    expect(new TextDecoder().decode(await read.read({ position: 0, length: 100 }))).toBe('rows')
    expect(await code(second.fs.stat('identity.json'))).toBe('notFound')
    expect(await second.fs.readdir('.')).toEqual(['peers.json', 'state'])
    expect(await second.fs.readdir('state')).toEqual(['deep'])
  })

  it('writes at a position, appends at the end, truncates, and writes back on sync', async () => {
    const store = createMemoryStore()
    const files = await createPageFiles(store)
    const file = await files.fs.open('log', 'w+')
    await file.write({ position: 0, data: text('hello') })
    await file.write({ position: 2, data: text('LL') })
    expect(await store.keys()).toEqual([])
    await file.sync()
    expect(new TextDecoder().decode(await store.get('log'))).toBe('heLLo')
    await file.truncate(2)
    expect((await file.stat()).size).toBe(2)
    await file.close()
    const append = await files.fs.open('log', 'a')
    await append.write({ position: 0, data: text('!!') })
    expect(new TextDecoder().decode(await append.read({ position: 0, length: 10 }))).toBe('he!!')
    await append.close()
    expect(new TextDecoder().decode(await store.get('log'))).toBe('he!!')
  })

  it('refuses what is outside the directory, a missing file, an exclusive create that exists and a write to a read-only handle', async () => {
    const files = await createPageFiles(createMemoryStore())
    for (const path of ['../x', 'a/../../x', '/etc/passwd', 'a\0b']) expect(await code(files.fs.open(path, 'w'))).toBe('denied')
    expect(await code(files.fs.open('missing', 'r'))).toBe('notFound')
    expect(await code(files.fs.open('no/parent', 'w'))).toBe('notFound')
    await write(files, 'x', 'x')
    expect(await code(files.fs.open('x', 'wx'))).toBe('exists')
    const read = await files.fs.open('x', 'r')
    expect(await code(read.write({ position: 0, data: text('y') }))).toBe('denied')
    expect(await code(files.fs.open('.', 'r'))).toBe('invalid')
  })

  it('renames a file, removes a folder only when told to remove what is in it, and never removes its own directory', async () => {
    const store = createMemoryStore()
    const files = await createPageFiles(store)
    await files.fs.mkdir('d')
    await write(files, 'd/a', 'a')
    await files.fs.rename('d/a', 'd/b')
    expect(await files.fs.readdir('d')).toEqual(['b'])
    expect([...await store.keys()]).toEqual(['d/b'])
    expect(await code(files.fs.rm('d'))).toBe('invalid')
    await files.fs.rm('d', { recursive: true })
    expect(await store.keys()).toEqual([])
    expect(await code(files.fs.rm('.', { recursive: true }))).toBe('denied')
  })

  it('holds at most 64 files open and gives a place back when one closes', async () => {
    const files = await createPageFiles(createMemoryStore())
    const held = []
    for (let index = 0; index < MAX_OPEN_FILES; index += 1) held.push(await files.fs.open(`f${String(index)}`, 'w'))
    expect(await code(files.fs.open('one-more', 'w'))).toBe('limit')
    await held[0]?.close()
    await files.fs.open('one-more', 'w')
  })
})
