import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { nodeLoaderStorage } from '../node-storage.js'

// The mark that tells the next start to verify an app's whole tree before serving it: a file beside the pin, outside code/.

const APP = 'https://app.example'

describe('nodeLoaderStorage, the full-check mark', () => {
  it('reads false before any mark, true once left, false again once cleared', async () => {
    const storage = nodeLoaderStorage(await mkdtemp(join(tmpdir(), 'orivon-loader-full-check-')))
    expect(await storage.readFullCheckMark(APP)).toBe(false)
    await storage.writeFullCheckMark(APP, true)
    expect(await storage.readFullCheckMark(APP)).toBe(true)
    await storage.writeFullCheckMark(APP, false)
    expect(await storage.readFullCheckMark(APP)).toBe(false)
  })

  it('belongs to one app, and clearing one that is not there is not an error', async () => {
    const storage = nodeLoaderStorage(await mkdtemp(join(tmpdir(), 'orivon-loader-full-check-')))
    await storage.writeFullCheckMark(APP, true)
    expect(await storage.readFullCheckMark('https://other.example')).toBe(false)
    await expect(storage.writeFullCheckMark('https://other.example', false)).resolves.toBeUndefined()
  })

  it('is not a pin, so it does not list the app as pinned', async () => {
    const storage = nodeLoaderStorage(await mkdtemp(join(tmpdir(), 'orivon-loader-full-check-')))
    await storage.writeFullCheckMark(APP, true)
    expect(await storage.listPinnedOrigins()).toEqual([])
  })
})
