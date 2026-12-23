import { describe, expect, it } from 'vitest'
import type { FolderWatch } from '../../../contracts/handles.js'
import { installOrivon } from '../main-world-socket.js'
import type { MainWorldWatchBridge, WatchBatch } from '../main-world-bridges.js'
import { LIMITS, asPage, fakeBridge, fakeDirectoryBridgeResult, fakeSocketBridgeResult } from './main-world-socket.test-helpers.js'

// DirectoryHandle.watch as the page holds it: `changes` asks only when read.

async function watching (batches: WatchBatch[]): Promise<{ watch: FolderWatch, asked: () => number, closedByPage: () => number }> {
  let asked = 0
  let closes = 0
  const bridge: MainWorldWatchBridge = {
    id: 'w1',
    closed: new Promise<void>(() => {}),
    next: async () => { asked++; return batches.shift() ?? await new Promise<WatchBatch>(() => {}) },
    close: async () => { closes++ }
  }
  const target: Record<string, unknown> = {}
  const main = fakeBridge(fakeSocketBridgeResult())
  main.fsUserSelectedDirectory = async () => fakeDirectoryBridgeResult({ watch: async () => bridge })
  installOrivon(main, LIMITS, target)
  const fs = (asPage(target.orivon) as { fs: { userSelected: (opts: { directory: true }) => Promise<{ watch: () => Promise<FolderWatch> }> } }).fs
  const dir = await fs.userSelected({ directory: true })
  return { watch: await dir.watch(), asked: () => asked, closedByPage: () => closes }
}

describe('orivon DirectoryHandle.watch', () => {
  it('asks for nothing until the page reads, and skips an empty answer', async () => {
    const { watch, asked } = await watching([{ changes: [], done: false }, { changes: [{ kind: 'entry', path: 'a' }], done: false }])
    await new Promise((resolve) => { setTimeout(resolve, 20) })
    expect(asked()).toBe(0)
    const reader = watch.changes.getReader()
    await expect(reader.read()).resolves.toEqual({ done: false, value: { kind: 'entry', path: 'a' } })
    expect(asked()).toBe(2)
  })

  it('ends the stream after the last changes', async () => {
    const { watch } = await watching([{ changes: [{ kind: 'entry', path: '.' }], done: true }])
    const reader = watch.changes.getReader()
    await expect(reader.read()).resolves.toMatchObject({ value: { path: '.' } })
    await expect(reader.read()).resolves.toMatchObject({ done: true })
  })

  it.each(['revoked', 'limit'] as const)('errors the stream with %s', async (code) => {
    const { watch } = await watching([{ changes: [], done: true, code }])
    await expect(watch.changes.getReader().read()).rejects.toMatchObject({ code })
  })

  it('close() and cancel() close the watch', async () => {
    const one = await watching([])
    await one.watch.close()
    await expect(one.watch.changes.getReader().read()).resolves.toMatchObject({ done: true })
    expect(one.closedByPage()).toBe(1)
    const two = await watching([])
    await two.watch.changes.cancel()
    expect(two.closedByPage()).toBe(1)
  })
})
