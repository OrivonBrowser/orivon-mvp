import { describe, expect, it } from 'vitest'
import { KEPT_MS, MAX_KEPT, createMemoryStorage, createUploadKeep } from '../uploads.js'
import type { StorageLike, UploadFile } from '../uploads.js'

const OWNER = 'space-of-the-site'
const POINTER = '0x0000000000000000000000000000000000000001'
const FILE: UploadFile = { filename: 'site/a.txt', pointer: POINTER, url: `eth://${POINTER}`, published: 'new' }
const STEPS = [{ kind: 'chunk' as const, pointer: '0x0000000000000000000000000000000000000002' }, { kind: 'file' as const, pointer: POINTER }]
const upload = (owner = OWNER) => ({ owner, files: [FILE], steps: STEPS })

/** A clock a test moves by hand. */
function clock (start = 1_000_000): { readonly now: () => number, readonly advance: (ms: number) => void } {
  let time = start
  return { now: () => time, advance: (ms) => { time += ms } }
}

const held = (storage: StorageLike): string[] => Array.from({ length: storage.length }, (_, at) => storage.key(at) as string)

describe('what the node keeps of an upload', () => {
  it('answers a record as it was kept, with the time it was kept at', () => {
    const { now } = clock(5_000)
    const keep = createUploadKeep(createMemoryStorage(), now)
    keep.keep('plan-1', upload())
    expect(keep.get(OWNER, 'plan-1')).toEqual({ ...upload(), savedAt: 5_000 })
  })

  it('answers a record to the one that started the upload alone', () => {
    const keep = createUploadKeep(createMemoryStorage())
    keep.keep('plan-1', upload())
    expect(keep.get('space-of-another-site', 'plan-1')).toBeUndefined()
    expect(keep.get('', 'plan-1')).toBeUndefined()
    expect(keep.get(OWNER, 'plan-2')).toBeUndefined()
    expect(keep.get(OWNER, 'plan-1')).toBeDefined()
  })

  it('answers the status of an upload that had nothing to send from its own record, which names no step', () => {
    const keep = createUploadKeep(createMemoryStorage())
    keep.keep('nothing', { owner: OWNER, files: [{ ...FILE, published: 'already' }], steps: [], nothingToSend: { chainId: 1 } })
    const record = keep.get(OWNER, 'nothing')
    expect(record?.nothingToSend).toEqual({ chainId: 1 })
    expect(record?.steps).toEqual([])
    expect(record?.files[0]?.published).toBe('already')
    expect(keep.get(OWNER, 'nothing')?.nothingToSend).toEqual({ chainId: 1 })
  })

  it('answers the status of a plan the person did not confirm from its own record, which keeps the steps it would have taken', () => {
    const keep = createUploadKeep(createMemoryStorage())
    keep.keep('declined', { ...upload(), declined: { chainId: 1 } })
    const record = keep.get(OWNER, 'declined')
    expect(record?.declined).toEqual({ chainId: 1 })
    expect(record?.nothingToSend).toBeUndefined()
    expect(record?.steps).toEqual(STEPS)
    expect(keep.get('space-of-another-site', 'declined')).toBeUndefined()
  })

  it('replaces the record of an id kept again, and forgets one on request, the id of no record included', () => {
    const storage = createMemoryStorage()
    const keep = createUploadKeep(storage)
    keep.keep('plan-1', upload())
    keep.keep('plan-1', { ...upload(), files: [] })
    expect(storage.length).toBe(1)
    expect(keep.get(OWNER, 'plan-1')?.files).toEqual([])
    keep.forget('plan-1')
    expect(keep.get(OWNER, 'plan-1')).toBeUndefined()
    expect(storage.length).toBe(0)
    expect(() => { keep.forget('no-such-plan') }).not.toThrow()
  })

  it('reads a record a page kept before it slept, from the storage alone', () => {
    const storage = createMemoryStorage()
    createUploadKeep(storage).keep('plan-1', upload())
    expect(createUploadKeep(storage).get(OWNER, 'plan-1')?.files).toEqual([FILE])
  })

  it('leaves what is not an upload record of the page\'s storage alone, when it sweeps and when it forgets', () => {
    const storage = createMemoryStorage()
    storage.setItem('theme', 'dark')
    const { now, advance } = clock()
    const keep = createUploadKeep(storage, now)
    keep.keep('plan-1', upload())
    advance(KEPT_MS + 1)
    keep.keep('plan-2', upload())
    keep.forget('plan-2')
    expect(held(storage)).toEqual(['theme'])
    expect(storage.getItem('theme')).toBe('dark')
  })

  it('sweeps a record older than a day when the next is kept, and not one a day old', () => {
    const storage = createMemoryStorage()
    const { now, advance } = clock()
    const keep = createUploadKeep(storage, now)
    keep.keep('first', upload())
    advance(KEPT_MS)
    keep.keep('second', upload())
    expect(keep.get(OWNER, 'first')).toBeDefined()
    advance(1)
    keep.keep('third', upload())
    expect(keep.get(OWNER, 'first')).toBeUndefined()
    expect(keep.get(OWNER, 'second')).toBeDefined()
    expect(keep.get(OWNER, 'third')).toBeDefined()
    expect(storage.length).toBe(2)
  })

  it('sweeps what is not a record when it keeps one, and answers nothing for it', () => {
    const storage = createMemoryStorage()
    storage.setItem('upload/broken', 'not json at all')
    storage.setItem('upload/wrong', JSON.stringify({ owner: 7, files: [], steps: [], savedAt: 1 }))
    storage.setItem('upload/missing', JSON.stringify({ owner: OWNER, files: [], savedAt: 1 }))
    const keep = createUploadKeep(storage)
    expect(keep.get(OWNER, 'broken')).toBeUndefined()
    expect(keep.get(OWNER, 'wrong')).toBeUndefined()
    expect(keep.get(OWNER, 'missing')).toBeUndefined()
    keep.keep('plan-1', upload())
    expect(held(storage)).toEqual(['upload/plan-1'])
  })

  it('keeps at most the most it holds, and lets go of the oldest first', () => {
    const storage = createMemoryStorage()
    const { now, advance } = clock()
    const keep = createUploadKeep(storage, now)
    const extra = 10
    for (let at = 0; at < MAX_KEPT + extra; at++) {
      keep.keep(`plan-${String(at)}`, upload())
      advance(1)
    }
    expect(storage.length).toBe(MAX_KEPT)
    for (let at = 0; at < extra; at++) expect(keep.get(OWNER, `plan-${String(at)}`)).toBeUndefined()
    for (let at = extra; at < MAX_KEPT + extra; at++) expect(keep.get(OWNER, `plan-${String(at)}`)).toBeDefined()
  })

  it('answers a record from every owner while it holds them, and bounds them together', () => {
    const storage = createMemoryStorage()
    const { now, advance } = clock()
    const keep = createUploadKeep(storage, now)
    for (let at = 0; at < MAX_KEPT; at++) {
      keep.keep(`plan-${String(at)}`, upload(`space-${String(at % 2)}`))
      advance(1)
    }
    keep.keep('latest', upload('space-1'))
    expect(storage.length).toBe(MAX_KEPT)
    expect(keep.get('space-0', 'plan-0')).toBeUndefined()
    expect(keep.get('space-1', 'plan-1')).toBeDefined()
    expect(keep.get('space-1', 'latest')).toBeDefined()
  })

  it('loses the files and never throws when the storage is full or refuses the write', () => {
    const refusing: StorageLike = {
      length: 0,
      key: () => null,
      getItem: () => null,
      setItem: () => { throw Object.assign(new Error('the quota is exceeded'), { name: 'QuotaExceededError' }) },
      removeItem: () => {}
    }
    const keep = createUploadKeep(refusing)
    expect(() => { keep.keep('plan-1', upload()) }).not.toThrow()
    expect(keep.get(OWNER, 'plan-1')).toBeUndefined()
    expect(() => { keep.forget('plan-1') }).not.toThrow()
  })

  it('answers nothing, and does not throw, for a record the storage cannot read', () => {
    const storage = createMemoryStorage()
    const keep = createUploadKeep(storage)
    keep.keep('plan-1', upload())
    const unreadable: StorageLike = { ...storage, length: 1, key: () => 'upload/plan-1', getItem: () => { throw new Error('the storage is gone') } }
    expect(createUploadKeep(unreadable).get(OWNER, 'plan-1')).toBeUndefined()
  })
})

describe('whose records are let go of', () => {
  it('drops the records of the spaces the browser retired, and every record at a clear, and nothing else of the storage', () => {
    const storage = createMemoryStorage()
    storage.setItem('theme', 'dark')
    const keep = createUploadKeep(storage)
    keep.keep('plan-1', upload('space-1'))
    keep.keep('plan-2', upload('space-2'))
    keep.retired(['space-1'], false)
    expect(keep.get('space-1', 'plan-1')).toBeUndefined()
    expect(keep.get('space-2', 'plan-2')).toBeDefined()
    keep.retired([], true)
    expect(held(storage)).toEqual(['theme'])
  })

  it('drops a record older than a day when the page starts and when it is read', () => {
    const storage = createMemoryStorage()
    const { now, advance } = clock()
    const keep = createUploadKeep(storage, now)
    keep.keep('plan-1', upload())
    keep.keep('plan-2', upload())
    advance(KEPT_MS + 1)
    expect(keep.get(OWNER, 'plan-1')).toBeUndefined()
    expect(held(storage)).toEqual(['upload/plan-2'])
    createUploadKeep(storage, now)
    expect(held(storage)).toEqual([])
  })

  it('makes room from the site that holds the most, so one that uploads much does not push out another\'s', () => {
    const storage = createMemoryStorage()
    const { now, advance } = clock()
    const keep = createUploadKeep(storage, now)
    keep.keep('quiet', upload('space-quiet'))
    for (let at = 0; at < MAX_KEPT * 2; at++) {
      advance(1)
      keep.keep(`busy-${String(at)}`, upload('space-busy'))
    }
    expect(storage.length).toBe(MAX_KEPT)
    expect(keep.get('space-quiet', 'quiet')).toBeDefined()
  })
})

describe('the storage held in memory', () => {
  it('holds, lists and removes values as the page\'s own storage does', () => {
    const storage = createMemoryStorage()
    expect(storage.length).toBe(0)
    expect(storage.getItem('a')).toBeNull()
    expect(storage.key(0)).toBeNull()
    storage.setItem('a', '1')
    storage.setItem('b', '2')
    storage.setItem('a', '3')
    expect(storage.length).toBe(2)
    expect(storage.getItem('a')).toBe('3')
    expect(held(storage)).toEqual(['a', 'b'])
    expect(storage.key(2)).toBeNull()
    storage.removeItem('a')
    storage.removeItem('no-such-key')
    expect(held(storage)).toEqual(['b'])
  })
})
