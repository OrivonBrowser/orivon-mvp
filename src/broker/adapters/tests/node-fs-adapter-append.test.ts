import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { nodeFs } from '../node-fs-adapter.js'

// A handle opened to append writes at the end of the file, on every system.
// The stand-in makes this one behave as the system that tells them apart.
vi.mock('node:fs/promises', async (original) => (await import('./positioned-append.test-helpers.js')).promisesMock(await original()))
vi.mock('node:fs', async (original) => (await import('./positioned-append.test-helpers.js')).fsMock(await original()))

const APP = 'https://app.example'
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)

async function target (): Promise<{ fs: ReturnType<typeof nodeFs>, path: string }> {
  const fs = nodeFs(await mkdtemp(join(tmpdir(), 'orivon-nodefs-append-')))
  return { fs, path: join(fs.rootFor(APP), 'log.txt') }
}

describe('nodeFs(...).open -- a handle opened to append', () => {
  it.each(['a', 'a+', 'ax', 'ax+'])('%s writes at the end, whatever position is named', async (flags) => {
    const { fs, path } = await target()
    const opened = await fs.open(path, flags)

    await opened.write({ position: 0, data: bytes('one\n') })
    await opened.write({ position: 0, data: bytes('two\n') })
    await opened.write({ position: 100, data: bytes('three\n') })

    expect(await readFile(path, 'utf8')).toBe('one\ntwo\nthree\n')
    await opened.destroy('closed')
  })

  it('keeps every line of two handles writing at once', async () => {
    const { fs, path } = await target()
    const first = await fs.open(path, 'a')
    const second = await fs.open(path, 'a')
    const lines = Array.from({ length: 40 }, (_, index) => `line ${String(index).padStart(2, '0')}\n`)

    await Promise.all(lines.map(async (line, index) => await (index % 2 === 0 ? first : second).write({ position: 0, data: bytes(line) })))

    const written = (await readFile(path, 'utf8')).split('\n').filter(Boolean).sort()
    expect(written).toEqual(lines.map((line) => line.trimEnd()))
    await first.destroy('closed')
    await second.destroy('closed')
  })

  it('writable() appends, with or without a start', async () => {
    const { fs, path } = await target()
    const opened = await fs.open(path, 'a')
    await opened.write({ position: 0, data: bytes('head\n') })

    for (const opts of [undefined, { start: 0 }]) {
      const writer = opened.writable(opts).getWriter()
      await writer.write(bytes('more\n'))
      await writer.close()
    }

    expect(await readFile(path, 'utf8')).toBe('head\nmore\nmore\n')
    await opened.destroy('closed')
  })

  it('leaves a handle not opened to append writing where it is told', async () => {
    const { fs, path } = await target()
    const opened = await fs.open(path, 'w+')

    await opened.write({ position: 0, data: bytes('aaaa') })
    await opened.write({ position: 1, data: bytes('b') })

    expect(await readFile(path, 'utf8')).toBe('abaa')
    await opened.destroy('closed')
  })
})
