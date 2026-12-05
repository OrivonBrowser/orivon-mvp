// When the browser says every space is retired (the person cleared cached data), the node's page stops the node, deletes the node's block and pin store and what SQLite keeps beside it, and leaves
// the keys of a node that publishes: what the node fetched for any site under any stamp is gone, whether or not the page listed the space, and the lasting addresses stay.
import { describe, expect, it, vi } from 'vitest'
import { emptyStore, inStore } from '../clear-store.js'
import { createPageFs } from '../storage/page-fs.js'
import { memoryBackend } from './memory-backend.test-helpers.js'

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)

/** The node's directory as the page holds it after a node ran: the cache, the keys and the files SQLite keeps beside each. */
async function stored () {
  const backend = memoryBackend()
  const fs = createPageFs(backend)
  const write = async (path: string, text = path): Promise<void> => {
    const file = await fs.open(path, 'w')
    await file.write({ position: 0, data: bytes(text) })
    await file.close()
  }
  for (const name of ['blocks.db', 'blocks.db-journal', 'blocks.db-wal', 'keys.db', 'keys.db-journal']) await write(name, `a block fetched before the clear: ${name}`)
  await fs.mkdir('blocks.db.lock')
  await fs.mkdir('keys.db.lock')
  await write('blocks.db.lock/owner')
  return { backend, fs }
}

const everyone = (backend: ReturnType<typeof memoryBackend>): string[] => [...backend.files.keys(), ...backend.directories].filter((path) => path !== '').sort()

describe('the node page at a clear of cached data', () => {
  it('names the block and pin store, and what SQLite keeps beside it, and not the keys', () => {
    for (const name of ['blocks.db', 'blocks.db-journal', 'blocks.db-wal', 'blocks.db-shm', 'blocks.db.lock']) expect(inStore(name), name).toBe(true)
    for (const name of ['keys.db', 'keys.db-journal', 'keys.db.lock', 'blocks', 'other.db']) expect(inStore(name), name).toBe(false)
  })

  it('deletes the store while the node is stopped, so a block fetched before the clear is gone, and keeps the keys', async () => {
    const { backend, fs } = await stored()
    const events: string[] = []
    const lifecycle = {
      whileStopped: async (work: () => Promise<void>): Promise<void> => {
        events.push(`stopped with ${String(everyone(backend).filter((path) => path.startsWith('blocks.db')).length)} store files`)
        await work()
        events.push('started again')
      }
    }
    await emptyStore({ lifecycle, fs })
    expect(events).toEqual(['stopped with 5 store files', 'started again'])
    expect(everyone(backend)).toEqual(['keys.db', 'keys.db-journal', 'keys.db.lock'])
    await expect(fs.stat('blocks.db')).rejects.toBeDefined()
  })

  it('leaves the keys alone when the store is already gone, and does the work again', async () => {
    const { backend, fs } = await stored()
    const lifecycle = { whileStopped: async (work: () => Promise<void>): Promise<void> => { await work() } }
    await emptyStore({ lifecycle, fs })
    await emptyStore({ lifecycle, fs })
    expect(everyone(backend)).toEqual(['keys.db', 'keys.db-journal', 'keys.db.lock'])
  })

  it('rejects when a file of the store cannot be deleted, so the browser keeps owing the clear, and still lets the node start again', async () => {
    const { backend, fs } = await stored()
    const resumed = vi.fn()
    const refusing = { ...fs, rm: async (path: string, options?: { readonly recursive?: boolean }) => { if (path === 'blocks.db-journal') throw new Error('busy'); await fs.rm(path, options) } }
    const lifecycle = { whileStopped: async (work: () => Promise<void>): Promise<void> => { try { await work() } finally { resumed() } } }
    await expect(emptyStore({ lifecycle, fs: refusing })).rejects.toThrow('busy')
    expect(resumed).toHaveBeenCalledOnce()
    expect(everyone(backend)).toContain('keys.db')
  })
})
