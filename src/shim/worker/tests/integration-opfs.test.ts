import { describe, expect, it } from 'vitest'
import { createOpfsFs } from '../integration-opfs.js'
import { FakeDirectory } from './support/fake-opfs.js'

const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)
const bytes = (value: string): Uint8Array => new TextEncoder().encode(value)

function rig (): ReturnType<typeof createOpfsFs> {
  return createOpfsFs(new FakeDirectory())
}

describe('a component\'s files over the origin\'s file system', () => {
  it('creates a file, reads it back at a position, and appends at another', async () => {
    const fs = rig()
    const file = await fs.open('note.txt', 'w+')
    expect(await file.write({ position: 0, data: bytes('hello') })).toBe(5)
    await file.write({ position: 5, data: bytes(' world') })
    expect(text(await file.read({ position: 6, length: 99 }))).toBe('world')
    expect((await fs.stat('note.txt'))).toMatchObject({ size: 11, isFile: true, isDirectory: false })
  })

  it('refuses to open what is not there, and what must not exist', async () => {
    const fs = rig()
    await expect(fs.open('missing', 'r')).rejects.toMatchObject({ code: 'notFound', platformCode: 'ENOENT' })
    await fs.open('there', 'w')
    await expect(fs.open('there', 'wx')).rejects.toMatchObject({ code: 'exists' })
  })

  it('empties a file opened for writing and refuses a write through a read-only handle', async () => {
    const fs = rig()
    await (await fs.open('f', 'w')).write({ position: 0, data: bytes('abc') })
    expect((await fs.stat('f')).size).toBe(3)
    const read = await fs.open('f', 'r')
    await expect(read.write({ position: 0, data: bytes('x') })).rejects.toMatchObject({ code: 'denied' })
    await fs.open('f', 'w')
    expect((await fs.stat('f')).size).toBe(0)
  })

  it('makes directories, lists them and removes them', async () => {
    const fs = rig()
    await fs.mkdir('a/b/c', { recursive: true })
    await (await fs.open('a/b/file', 'w')).close()
    expect([...await fs.readdir('a/b')].sort()).toEqual(['c', 'file'])
    expect(await fs.stat('a')).toMatchObject({ isDirectory: true })
    await expect(fs.rm('a/b')).rejects.toMatchObject({ platformCode: 'ENOTEMPTY' })
    await fs.rm('a', { recursive: true })
    await expect(fs.stat('a')).rejects.toMatchObject({ code: 'notFound' })
  })

  it('refuses mkdir over what exists, readdir of a file and the root as a name', async () => {
    const fs = rig()
    await fs.mkdir('d')
    await expect(fs.mkdir('d')).rejects.toMatchObject({ code: 'exists' })
    await (await fs.open('d/f', 'w')).close()
    await expect(fs.readdir('d/f')).rejects.toMatchObject({ platformCode: 'ENOTDIR' })
    await expect(fs.rm('.')).rejects.toMatchObject({ code: 'invalid' })
    expect(await fs.readdir('.')).toEqual(['d'])
  })

  it('renames a file into another directory', async () => {
    const fs = rig()
    await fs.mkdir('to')
    await (await fs.open('from.txt', 'w')).write({ position: 0, data: bytes('x') })
    await fs.rename('from.txt', 'to/moved.txt')
    await expect(fs.stat('from.txt')).rejects.toMatchObject({ code: 'notFound' })
    expect((await fs.stat('to/moved.txt')).size).toBe(1)
  })

  it('truncates a file and streams it in and out', async () => {
    const fs = rig()
    const file = await fs.open('s', 'w+')
    const writer = file.writable().getWriter()
    await writer.write(bytes('0123456789'))
    await writer.close()
    await file.truncate(6)
    const chunks: string[] = []
    const reader = file.readable({ start: 2 }).getReader()
    for (let part = await reader.read(); !part.done; part = await reader.read()) chunks.push(text(part.value))
    expect(chunks.join('')).toBe('2345')
  })
})
