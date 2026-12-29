// A file's descriptor number has one owner, its handle: ending a stream of the handle never closes it.

import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nodeFs } from '../node-fs-adapter.js'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

function setUp (): { open: ReturnType<typeof nodeFs>['open'], a: string, b: string } {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-fd-'))
  dirs.push(dir)
  const a = join(dir, 'a')
  const b = join(dir, 'b')
  writeFileSync(a, 'a'.repeat(300_000))
  writeFileSync(b, 'b'.repeat(300_000))
  return { open: nodeFs(dir).open, a, b }
}

const settle = async (): Promise<void> => { await new Promise((resolve) => { setTimeout(resolve, 50) }) }
const first = async (file: Awaited<ReturnType<ReturnType<typeof nodeFs>['open']>>): Promise<string> =>
  Buffer.from(await file.read({ position: 0, length: 1 })).toString()

describe('a stream that ends early leaves its handle open', () => {
  it('a cancelled readable() closes nothing: the handle still reads its own file, and a later file stays open', async () => {
    const { open, a, b } = setUp()
    const one = await open(a, 'r')
    const reader = one.readable().getReader()
    await reader.read()
    await reader.cancel()
    await settle()

    const two = await open(b, 'r')
    expect(await first(one)).toBe('a')
    await one.destroy('closed')
    expect(await first(two)).toBe('b')
    await two.destroy('closed')
  })

  it('an aborted writable() closes nothing', async () => {
    const { open, a, b } = setUp()
    const one = await open(a, 'r+')
    const writer = one.writable().getWriter()
    await writer.write(new Uint8Array([97]))
    await writer.abort().catch(() => {})
    await settle()

    const two = await open(b, 'r')
    expect(await first(one)).toBe('a')
    await one.destroy('closed')
    expect(await first(two)).toBe('b')
    await two.destroy('closed')
  })

  it('gives no stream that reads once the handle is closed', async () => {
    const { open, a } = setUp()
    const one = await open(a, 'r')
    await one.destroy('closed')
    await expect(one.readable().getReader().read()).rejects.toMatchObject({ code: 'revoked' })
  })

  for (const reason of ['closed', 'revoked'] as const) {
    it(`a handle destroyed ('${reason}') under a paused readable() ends the stream, which reads no other file`, async () => {
      const { open, a, b } = setUp()
      const one = await open(a, 'r')
      const reader = one.readable().getReader()
      await reader.read()
      await one.destroy(reason)

      const two = await open(b, 'r')
      let text = ''
      try {
        for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) text += Buffer.from(chunk.value).toString()
      } catch {
        // The stream may end by failing.
      }
      expect(text).not.toContain('b')
      expect(await first(two)).toBe('b')
      await two.destroy('closed')
    })
  }
})
