import { describe, expect, it } from 'vitest'
import { MAX_CHECKPOINTS, MAX_FILE_BYTES, MAX_HISTORY_BYTES, MAX_SUMMARY_PATHS } from '../bounds.js'
import { diffManifests, historyBytes, isSame, needsCheckpoint, overflow, referenced, summarise } from '../checkpoints.js'
import type { Checkpoint, HeldEntry } from '../checkpoints.js'

const entry = (path: string, version: number, bytes = 10): HeldEntry => ({ path, version, bytes })
const point = (seq: number, files: HeldEntry[], task = 't', step = seq): Checkpoint => ({ seq, kind: 'step', task, step, note: 'n', at: seq, files })

describe('what changed between two states of the workspace', () => {
  it('tells the files added, changed (a new version) and removed, each by path', () => {
    const before = [entry('a', 1), entry('b', 2), entry('c', 3)]
    const after = [entry('a', 1), entry('b', 9), entry('d', 4)]
    expect(diffManifests(before, after)).toEqual({ added: ['d'], changed: ['b'], removed: ['c'] })
  })

  it('tells that two states are the same when every file has the same version', () => {
    expect(isSame([entry('a', 1)], [entry('a', 1)])).toBe(true)
    expect(isSame([entry('a', 1)], [entry('a', 2)])).toBe(false)
    expect(isSame([], [])).toBe(true)
  })

  it('summarises with counts and the first paths of each kind', () => {
    const added = Array.from({ length: MAX_SUMMARY_PATHS + 3 }, (_, index) => `new${String(index)}`)
    const summary = summarise({ added, changed: ['x'], removed: [] })
    expect(summary.added).toBe(MAX_SUMMARY_PATHS + 3)
    expect(summary.paths.added).toEqual(added.slice(0, MAX_SUMMARY_PATHS))
    expect(summary).toMatchObject({ changed: 1, removed: 0, paths: { changed: ['x'], removed: [] } })
  })
})

describe('when a step needs a checkpoint', () => {
  const key = { task: 't1', step: 2, note: 'n' }

  it('needs one when there is none, or the newest was taken for another step, another task or a restore', () => {
    expect(needsCheckpoint(undefined, key)).toBe(true)
    expect(needsCheckpoint(point(1, [], 't1', 1), key)).toBe(true)
    expect(needsCheckpoint(point(1, [], 't2', 2), key)).toBe(true)
    expect(needsCheckpoint({ ...point(1, [], '', 0), kind: 'restore' }, key)).toBe(true)
  })

  it('needs none when the newest was taken for this very step: one checkpoint per step, before its first change', () => {
    expect(needsCheckpoint(point(1, [], 't1', 2), key)).toBe(false)
  })
})

describe('the bytes only checkpoints hold, and the ring', () => {
  it('counts a version no file has now once, however many checkpoints name it', () => {
    const old = entry('a', 1, 100)
    expect(historyBytes([point(1, [old]), point(2, [old, entry('b', 2, 7)])], [entry('a', 5, 100), entry('b', 2, 7)])).toBe(100)
  })

  it('counts nothing for versions the files still have', () => {
    expect(historyBytes([point(1, [entry('a', 1, 100)])], [entry('a', 1, 100)])).toBe(0)
  })

  it('keeps the ring within its count by dropping the oldest', () => {
    const many = Array.from({ length: MAX_CHECKPOINTS + 3 }, (_, index) => point(index + 1, []))
    expect(overflow(many, [])).toEqual([1, 2, 3])
    expect(overflow(many.slice(0, MAX_CHECKPOINTS), [])).toEqual([])
  })

  it('keeps the bytes only checkpoints hold within their bound by dropping the oldest', () => {
    const files = (seq: number): HeldEntry[] => Array.from({ length: 8 }, (_, index) => entry(`f${String(index)}`, seq * 100 + index, MAX_FILE_BYTES))
    const points = Array.from({ length: 10 }, (_, index) => point(index + 1, files(index + 1)))
    const dropped = overflow(points, [])
    expect(dropped).toEqual([1, 2, 3, 4])
    expect(historyBytes(points.filter((each) => !dropped.includes(each.seq)), [])).toBeLessThanOrEqual(MAX_HISTORY_BYTES)
  })

  it('never drops the newest, even when it alone passes the bytes', () => {
    const huge = point(7, Array.from({ length: 100 }, (_, index) => entry(`f${String(index)}`, index, MAX_FILE_BYTES)))
    expect(overflow([point(5, []), point(6, []), huge], [])).toEqual([5, 6])
  })

  it('names the versions something still holds: a file now or a checkpoint', () => {
    expect([...referenced([point(1, [entry('a', 1)])], [entry('b', 2)])].sort()).toEqual([1, 2])
  })
})
