import { describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { onAppOriginRetired, registerAppOrigin, retireAppOrigin } from '../../../loader/electron/app-partitions.js'
import { originHash } from '../../../broker/grants/origin-hash.js'
import type { Session } from 'electron'
import { CLEARED_MARKS_DIRECTORY, LEGACY_CLEARED_MARKS_DIRECTORIES, SERVED_LIVE, clearedOriginsIn, clearedOriginsInMemory, forgetWebsiteWorkers, pinMoved, prepareWebsiteWorkers } from '../website-workers.js'
import type { Serving } from '../website-workers.js'

const ORIGIN = 'https://app.ipfs.orivon'

/** A serving from the pin of build `build`, where websites run unless `ownPartition` says the app has a partition of its own. */
const pin = (build: string, ownPartition = false): Serving => ({ from: 'pin', build, ownPartition })
const live: Serving = { from: 'verifier', build: undefined, ownPartition: false }

const recorder = (): { cleared: string[], storage: { clearStorageData: (options: { origin: string, storages: Array<'serviceworkers' | 'cachestorage'> }) => Promise<void> } } => {
  const cleared: string[] = []
  return { cleared, storage: { clearStorageData: async (options) => { cleared.push(options.origin) } } }
}

describe('forgetWebsiteWorkers', () => {
  it("drops the origin's service workers and Cache Storage, and nothing else of the session", async () => {
    const cleared: Array<{ origin: string, storages: string[] }> = []
    await forgetWebsiteWorkers({ clearStorageData: async (options) => { cleared.push(options) } }, 'https://app.ipfs.orivon')
    expect(cleared).toEqual([{ origin: 'https://app.ipfs.orivon', storages: ['serviceworkers', 'cachestorage'] }])
  })

  it('lets a failure to clear reach the caller, so the app is not served around a worker it could not drop', async () => {
    await expect(forgetWebsiteWorkers({ clearStorageData: async () => { throw new Error('storage busy') } }, 'https://app.ipfs.orivon')).rejects.toThrow('storage busy')
  })
})

describe('prepareWebsiteWorkers', () => {
  it('clears each time an app is served live, since it was a website a moment ago, and marks the origin as served live', async () => {
    const { cleared, storage } = recorder()
    const marks = clearedOriginsInMemory()
    await prepareWebsiteWorkers([storage], ORIGIN, live, marks)
    await prepareWebsiteWorkers([storage], ORIGIN, live, marks)
    expect(cleared).toEqual([ORIGIN, ORIGIN])
    expect(marks.clearedFor(ORIGIN)).toBe(SERVED_LIVE)
  })

  it('clears an app served from its pin once per build, for one that moved to the shared session with a website\'s workers in it, and then leaves its own', async () => {
    const { cleared, storage } = recorder()
    const marks = clearedOriginsInMemory()
    expect(await prepareWebsiteWorkers([storage], ORIGIN, pin('A'), marks)).toEqual({ removed: true, moved: false })
    expect(await prepareWebsiteWorkers([storage], ORIGIN, pin('A'), marks)).toEqual({ removed: false, moved: false })
    expect(cleared).toEqual([ORIGIN])
    expect(marks.clearedFor(ORIGIN)).toBe('A')
  })

  it('does not clear again from the pin after the live serving did, and the mark then names the pin\'s build', async () => {
    const { cleared, storage } = recorder()
    const marks = clearedOriginsInMemory()
    await prepareWebsiteWorkers([storage], ORIGIN, live, marks)
    expect(await prepareWebsiteWorkers([storage], ORIGIN, pin('A'), marks)).toEqual({ removed: false, moved: false })
    expect(cleared).toEqual([ORIGIN])
    expect(marks.clearedFor(ORIGIN)).toBe('A')
  })

  it('clears again when the pin names another build than the mark does, and says the pin moved', async () => {
    const { cleared, storage } = recorder()
    const marks = clearedOriginsInMemory()
    await prepareWebsiteWorkers([storage], ORIGIN, pin('A'), marks)
    expect(pinMoved(marks, ORIGIN, pin('B'))).toBe(true)
    expect(await prepareWebsiteWorkers([storage], ORIGIN, pin('B'), marks)).toEqual({ removed: true, moved: true })
    expect(cleared).toEqual([ORIGIN, ORIGIN])
  })

  it('leaves the mark on the earlier build when the pin moved where websites run, so a stop before the pages are gone clears again at the next start', async () => {
    const { storage } = recorder()
    const marks = clearedOriginsInMemory()
    await prepareWebsiteWorkers([storage], ORIGIN, pin('A'), marks)
    await prepareWebsiteWorkers([storage], ORIGIN, pin('B'), marks)
    expect(marks.clearedFor(ORIGIN)).toBe('A')
    marks.add(ORIGIN, 'B')
    expect(await prepareWebsiteWorkers([storage], ORIGIN, pin('B'), marks)).toEqual({ removed: false, moved: false })
  })

  it('says the pin moved for none of a first serving, a serving of the same build, a live serving, or an origin with no mark', () => {
    const marks = clearedOriginsInMemory()
    expect(pinMoved(marks, ORIGIN, pin('A'))).toBe(false)
    marks.add(ORIGIN, 'A')
    expect(pinMoved(marks, ORIGIN, pin('A'))).toBe(false)
    expect(pinMoved(marks, ORIGIN, live)).toBe(false)
    marks.add(ORIGIN, SERVED_LIVE)
    expect(pinMoved(marks, ORIGIN, pin('A'))).toBe(false)
  })

  it('does not mark an origin whose clearing failed, so the next start tries again', async () => {
    const marks = clearedOriginsInMemory()
    await expect(prepareWebsiteWorkers([{ clearStorageData: async () => { throw new Error('storage busy') } }], ORIGIN, pin('A'), marks)).rejects.toThrow('storage busy')
    expect(marks.clearedFor(ORIGIN)).toBeUndefined()
  })

  it('keeps the earlier build\'s mark when the clearing for a moved pin failed', async () => {
    const marks = clearedOriginsInMemory()
    marks.add(ORIGIN, 'A')
    await expect(prepareWebsiteWorkers([{ clearStorageData: async () => { throw new Error('storage busy') } }], ORIGIN, pin('B'), marks)).rejects.toThrow('storage busy')
    expect(marks.clearedFor(ORIGIN)).toBe('A')
  })

  it('clears the origin in every session the website may have run in, not only the first', async () => {
    const first = recorder()
    const second = recorder()
    await prepareWebsiteWorkers([first.storage, second.storage], ORIGIN, pin('A'), clearedOriginsInMemory())
    expect(first.cleared).toEqual([ORIGIN])
    expect(second.cleared).toEqual([ORIGIN])
  })

  it('clears again from the pin once the origin stopped being served, since a website may have registered a worker meanwhile', async () => {
    const { cleared, storage } = recorder()
    const marks = clearedOriginsInMemory()
    await prepareWebsiteWorkers([storage], ORIGIN, pin('A'), marks)
    marks.forget(ORIGIN)
    await prepareWebsiteWorkers([storage], ORIGIN, pin('A'), marks)
    expect(cleared).toEqual([ORIGIN, ORIGIN])
  })

  it('clears a website\'s worker again when the pin lands after the app was retired, which is how a block ends the app', async () => {
    const protocol = { isProtocolHandled: () => false, unhandle: () => {}, handle: () => {} }
    const appSession = { protocol } as unknown as Session
    const { cleared, storage } = recorder()
    const marks = clearedOriginsInMemory()
    const stop = onAppOriginRetired((origin) => { marks.forget(origin) })
    try {
      registerAppOrigin(appSession, ORIGIN, async () => new Response('app'), 'verifier')
      await prepareWebsiteWorkers([storage], ORIGIN, live, marks)
      retireAppOrigin(appSession, ORIGIN)
      await prepareWebsiteWorkers([storage], ORIGIN, pin('A'), marks)
      expect(cleared).toEqual([ORIGIN, ORIGIN])
    } finally {
      stop()
    }
  })

  it('remembers the build it cleared for across a restart in files, one per origin', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'orivon-cleared-'))
    try {
      const { cleared, storage } = recorder()
      await prepareWebsiteWorkers([storage], ORIGIN, pin('A'), clearedOriginsIn(directory))
      await prepareWebsiteWorkers([storage], ORIGIN, pin('A'), clearedOriginsIn(directory))
      expect(cleared).toEqual([ORIGIN])
      expect(clearedOriginsIn(directory).clearedFor('https://other.ipfs.orivon')).toBeUndefined()
      await prepareWebsiteWorkers([storage], ORIGIN, pin('B'), clearedOriginsIn(directory))
      expect(cleared).toEqual([ORIGIN, ORIGIN])
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  describe('for an app that runs in a partition of its own', () => {
    it('clears that partition when the pin moved to another build, and leaves the mark on the earlier build until the pages of that build are gone, as where websites run', async () => {
      const own = recorder()
      const marks = clearedOriginsInMemory()
      marks.add(ORIGIN, 'A')
      expect(await prepareWebsiteWorkers([own.storage], ORIGIN, pin('B', true), marks)).toEqual({ removed: true, moved: true })
      expect(own.cleared).toEqual([ORIGIN])
      expect(marks.clearedFor(ORIGIN)).toBe('A')
    })

    it('clears nothing at its first serving, where no website ever installed a worker, and marks the build it finds', async () => {
      const own = recorder()
      const marks = clearedOriginsInMemory()
      expect(await prepareWebsiteWorkers([own.storage], ORIGIN, pin('A', true), marks)).toEqual({ removed: false, moved: false })
      expect(own.cleared).toEqual([])
      expect(marks.clearedFor(ORIGIN)).toBe('A')
    })

    it('leaves the partition alone when the build is the one marked', async () => {
      const own = recorder()
      const marks = clearedOriginsInMemory()
      marks.add(ORIGIN, 'A')
      await prepareWebsiteWorkers([own.storage], ORIGIN, pin('A', true), marks)
      expect(own.cleared).toEqual([])
    })

    it('does not move the mark when the clearing failed', async () => {
      const marks = clearedOriginsInMemory()
      marks.add(ORIGIN, 'A')
      await expect(prepareWebsiteWorkers([{ clearStorageData: async () => { throw new Error('storage busy') } }], ORIGIN, pin('B', true), marks)).rejects.toThrow('storage busy')
      expect(marks.clearedFor(ORIGIN)).toBe('A')
    })
  })
})

describe('the marks that say which build a website\'s workers were cleared for', () => {
  it('forget an origin in files, and only that one', () => {
    const directory = mkdtempSync(join(tmpdir(), 'orivon-cleared-'))
    try {
      const marks = clearedOriginsIn(directory)
      marks.add(ORIGIN, 'A')
      marks.add('https://other.ipfs.orivon', 'A')
      marks.forget(ORIGIN)
      marks.forget('https://never.ipfs.orivon')
      expect(clearedOriginsIn(directory).clearedFor(ORIGIN)).toBeUndefined()
      expect(clearedOriginsIn(directory).clearedFor('https://other.ipfs.orivon')).toBe('A')
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('live in a directory of their own, so a mark an earlier build wrote does not stand for the guard or for a build', async () => {
    const base = mkdtempSync(join(tmpdir(), 'orivon-marks-'))
    try {
      for (const earlier of LEGACY_CLEARED_MARKS_DIRECTORIES) {
        expect(CLEARED_MARKS_DIRECTORY).not.toBe(earlier)
        mkdirSync(join(base, earlier), { recursive: true })
        writeFileSync(join(base, earlier, originHash(ORIGIN)), '')
      }
      const marks = clearedOriginsIn(join(base, CLEARED_MARKS_DIRECTORY))
      expect(marks.clearedFor(ORIGIN)).toBeUndefined()
      const { cleared, storage } = recorder()
      await prepareWebsiteWorkers([storage], ORIGIN, pin('A'), marks)
      expect(cleared).toEqual([ORIGIN])
      expect(readFileSync(join(base, CLEARED_MARKS_DIRECTORY, originHash(ORIGIN)), 'utf8')).toBe('A')
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })

  it('name no build when the file is empty, which is the shape the marks had before they named a build', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'orivon-cleared-'))
    try {
      writeFileSync(join(directory, originHash(ORIGIN)), '')
      const { cleared, storage } = recorder()
      await prepareWebsiteWorkers([storage], ORIGIN, pin('A'), clearedOriginsIn(directory))
      expect(cleared).toEqual([ORIGIN])
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })
})
